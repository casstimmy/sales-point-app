/**
 * MenuScreen Component
 * 
 * MENU tab - displays product categories from database.
 * - Fetches categories and products from API
 * - Category click loads products from database
 * - At the Hotel till, room cards show their guest and open the room (HotelDesk)
 * - Card sizes and gaps come from System Settings (MenuCards)
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSyncAlt, faWifi, faX, faSearch } from '@fortawesome/free-solid-svg-icons';
import { useCart } from '../../context/CartContext';
import PaymentPanel from './PaymentPanel';
import { useStaff } from '../../context/StaffContext';
import { getLocalCategories, getLocalProductsByCategory, syncCategories, syncProducts, getAllLocalProducts } from '../../lib/indexedDB';
import { initOfflineSync, getOnlineStatus, syncPendingTransactions, syncPendingTillCloses } from '../../lib/offlineSync';
import { cleanupOldTransactions } from '../../lib/indexedDBCleanup';
import AlphaKeyboardModal from '../common/AlphaKeyboardModal';
import { useUiSettings } from '../../hooks/useUiSettings';
import { isRoomProduct } from '../../lib/roomReservations';
import { atLocation } from '../../lib/locationStock';
import { RoomsSummary, useHotelDesk } from './HotelDesk';
import { CardGrid, CategoryCard, ProductCard, RoomCard } from './MenuCards';

const normalizeLocationToken = (value) =>
  String(value || '')
    .trim()
    .toLowerCase();

// Default categories to show if API fails and no cache exists
const DEFAULT_CATEGORIES = [
  { _id: '1', name: 'Bakery' },
  { _id: '2', name: 'Drinks' },
  { _id: '3', name: 'Food' },
  { _id: '4', name: 'Hotel' },
  { _id: '5', name: 'Wine' },
];

export default function MenuScreen() {
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [products, setProducts] = useState([]);
  const [allProducts, setAllProducts] = useState([]); // All products for global search
  const [searchTerm, setSearchTerm] = useState(''); // Current input value
  const [appliedSearch, setAppliedSearch] = useState(''); // Search only applied on button click
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pictureRound, setPictureRound] = useState(0); // Goes up to try pictures that failed again
  const [error, setError] = useState(null); // Track errors for data fetching
  const [isOnline, setIsOnline] = useState(true); // Track online status
  const [showSearchKeyboard, setShowSearchKeyboard] = useState(false);
  const handleManualSyncRef = useRef(null);
  const { addItem, activeCart, showPaymentPanel } = useCart();
  const { location } = useStaff(); // Get store location
  const settings = useUiSettings();
  const hotel = useHotelDesk();

  const handleProductSelect = (product) => {
    if (isRoomProduct(product)) {
      hotel.openRoom(product);
      return;
    }

    addItem({
      id: product._id || product.id,
      name: product.name,
      price: product.salePriceIncTax,
      category: product.category,
      quantity: 1,
      productType: product.productType || 'standard',
    });
  };

  const filterProductsForLocation = useCallback((productList = []) => {
    if (!Array.isArray(productList)) return [];

    const locationTokens = new Set([
      normalizeLocationToken(location?._id),
      normalizeLocationToken(location?.id),
      normalizeLocationToken(location?.name),
      normalizeLocationToken(location?.code),
    ].filter(Boolean));

    if (locationTokens.size === 0) {
      return [];
    }

    return productList.filter((product) => {
      if (!Array.isArray(product?.locations) || product.locations.length === 0) {
        return false;
      }

      return product.locations.some((locationEntry) => {
        if (locationEntry && typeof locationEntry === 'object') {
          return [locationEntry._id, locationEntry.id, locationEntry.name, locationEntry.code].some((candidate) => {
            const token = normalizeLocationToken(candidate);
            return token && locationTokens.has(token);
          });
        }

        const token = normalizeLocationToken(locationEntry);
        return token && locationTokens.has(token);
      });
    });
  }, [location?._id, location?.id, location?.name, location?.code]);

  const recordSyncTime = useCallback((value = new Date()) => {
    const syncTime = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(syncTime.getTime())) {
      return;
    }

    setLastSyncTime(syncTime);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pos:sync-state-changed', {
          detail: { syncedAt: syncTime.toISOString() },
        })
      );
    }
  }, []);

  // Initialize offline sync on mount ONLY (empty deps — runs once)
  useEffect(() => {
    initOfflineSync();
    
    // Clean up old invalid transactions from previous schema
    cleanupOldTransactions().catch(err => {
      console.error('Cleanup failed:', err);
    });
    
    // DON'T clear categories cache on mount — it wipes offline data.
    // Categories are always refreshed from API when online in the fetchCategories effect.
    
    // Listen for online/offline changes
    const handleOnline = () => {
      console.log('🟢 Online');
      setIsOnline(true);
    };
    
    const handleOffline = () => {
      console.log('🔴 Offline');
      setIsOnline(false);
    };
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    setIsOnline(getOnlineStatus());
    
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Listen for transaction completion to refresh products (separate effect so it
  // re-binds when selectedCategory changes, but doesn't re-run initOfflineSync)
  useEffect(() => {
    let left = false;
    const show = (list) => !left && setProducts(list);
    const handleTransactionCompleted = async () => {
      console.log('📲 Transaction completed event received, refreshing products...');

      // Check if auto-refresh is enabled in UI settings
      let autoRefresh = true;
      try {
        const stored = localStorage.getItem('uiSettings');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed?.system?.autoRefreshProducts === false) autoRefresh = false;
        }
      } catch (e) {}

      // If online + auto-refresh enabled, fetch fresh quantities from API
      if (autoRefresh && getOnlineStatus()) {
        try {
          // Quick network quality check — abort after 3s to avoid blocking slow connections
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 3000);

          if (selectedCategory) {
            const categoryId = selectedCategory._id || selectedCategory.id;
            let refreshUrl = `/api/products?category=${encodeURIComponent(categoryId)}`;
            if (location?._id) {
              refreshUrl += `&locationId=${encodeURIComponent(location._id)}`;
            }
            const response = await fetch(
              refreshUrl,
              { signal: controller.signal }
            );
            clearTimeout(timeout);

            if (response.ok) {
              const data = await response.json();
              const freshProducts = data.data || [];
              if (freshProducts.length > 0) {
                show(freshProducts);
                // Also update IndexedDB with fresh data
                try { await syncProducts(freshProducts); } catch (e) {}
                console.log(`✅ Auto-refreshed ${freshProducts.length} products from API`);
                return;
              }
            }
          }
        } catch (err) {
          // Network too slow or offline — fall through to local DB
          if (err.name !== 'AbortError') {
            console.warn('⚠️ Auto-refresh from API failed:', err.message);
          } else {
            console.log('⏱️ Auto-refresh skipped — network too slow');
          }
        }
      }

      // Fallback: reload from local DB (offline or auto-refresh disabled)
      if (selectedCategory) {
        const categoryName = selectedCategory.name;
        const categoryId = selectedCategory._id || selectedCategory.id;
        let localProducts = await getLocalProductsByCategory(categoryName);
        if (!localProducts || localProducts.length === 0) {
          localProducts = await getLocalProductsByCategory(categoryId);
        }
        if (localProducts && localProducts.length > 0) {
          show(filterProductsForLocation(localProducts));
        }
      }
    };

    // When coming back online, queue a product refresh if auto-refresh is enabled
    const handleBackOnline = async () => {
      let autoRefresh = true;
      try {
        const stored = localStorage.getItem('uiSettings');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed?.system?.autoRefreshProducts === false) autoRefresh = false;
        }
      } catch (e) {}

      if (autoRefresh) {
        console.log('🟢 Back online — auto-refreshing products...');
        // Small delay to let network stabilize
        setTimeout(() => {
          handleManualSyncRef.current?.();
        }, 2000);
      }
    };

    window.addEventListener('transactions:completed', handleTransactionCompleted);
    window.addEventListener('online', handleBackOnline);
    
    return () => {
      left = true;
      window.removeEventListener('transactions:completed', handleTransactionCompleted);
      window.removeEventListener('online', handleBackOnline);
    };
  }, [selectedCategory, location, filterProductsForLocation]);

  // Listen for sidebar cloud sync to refresh products/categories/images
  useEffect(() => {
    const handleProductsRefresh = () => {
      console.log('🔄 Products refresh triggered from sidebar sync');
      // Clear failed images so they retry loading
      setPictureRound((round) => round + 1);
      // Trigger the manual sync which fetches all products and categories
      handleManualSyncRef.current?.();
    };

    window.addEventListener('sync:products-refresh', handleProductsRefresh);
    return () => window.removeEventListener('sync:products-refresh', handleProductsRefresh);
  }, []);

  // Log when categories change
  useEffect(() => {
    console.log("📦 Categories state updated:", categories.length, "categories");
  }, [categories]);

  const filterCategoriesForLocation = useCallback((categoryList = []) => {
    const locationCategoryIds = location?.categories || location?.categoryIds;
    if (!Array.isArray(locationCategoryIds) || locationCategoryIds.length === 0) {
      return categoryList;
    }
    const idSet = new Set(locationCategoryIds.map(id => String(id)));
    return categoryList.filter(cat => idSet.has(String(cat?._id || cat?.id)));
  }, [location?.categories, location?.categoryIds]);

  // Log when products change
  useEffect(() => {
    console.log("🛍️ Products state updated:", products.length, "products");
  }, [products]);

  // Fetch categories on mount and when location changes
  useEffect(() => {
    const fetchCategories = async () => {
      try {
        console.log("📦 Loading categories...");
        console.log("📍 Current location:", location);
        setError(null); // Clear previous errors
        
        // If location is available, always fetch from API (skip IndexedDB)
        // This ensures we get only categories for this location
        if (location?._id) {
          console.log("📥 Location found, fetching from API with location filter...");
          const url = `/api/categories?location=${location._id}`;
          console.log("🔗 API URL:", url);
          
          try {
            const response = await fetch(url);
            if (response.ok) {
              const data = await response.json();
              console.log("📦 Categories from API:", data.data);
              const categories = data.data || [];
              
              if (categories.length > 0) {
                const filtered = filterCategoriesForLocation(categories);
                setCategories(filtered);
                // Save to IndexedDB for offline support
                await syncCategories(filtered);
                // Also save to localStorage as backup cache
                try { localStorage.setItem('cachedCategories', JSON.stringify(filtered)); } catch (e) {}
                recordSyncTime();
                // Auto-select first category
                setSelectedCategory(filtered[0] || null);
              } else {
                console.warn("⚠️ No categories found for this location, using defaults");
                const filtered = filterCategoriesForLocation(DEFAULT_CATEGORIES);
                setCategories(filtered);
                setSelectedCategory(filtered[0] || null);
              }
            } else {
              console.warn(`⚠️ API returned ${response.status}, trying local cache...`);
              // Try local cache on API failure
              const localCategories = await getLocalCategories();
              if (localCategories && localCategories.length > 0) {
                console.log("✅ Using cached categories");
                const filtered = filterCategoriesForLocation(localCategories);
                setCategories(filtered);
                setSelectedCategory(filtered[0] || null);
              } else {
                console.log("📦 Using default categories as fallback");
                const filtered = filterCategoriesForLocation(DEFAULT_CATEGORIES);
                setCategories(filtered);
                setSelectedCategory(filtered[0] || null);
              }
            }
          } catch (fetchErr) {
            console.warn("⚠️ Fetch error, trying local cache...", fetchErr);
            // Try local cache on fetch error
            const localCategories = await getLocalCategories();
            if (localCategories && localCategories.length > 0) {
              console.log("✅ Using cached categories");
              const filtered = filterCategoriesForLocation(localCategories);
              setCategories(filtered);
              setSelectedCategory(filtered[0] || null);
            } else {
              console.log("📦 Using default categories as fallback");
              const filtered = filterCategoriesForLocation(DEFAULT_CATEGORIES);
              setCategories(filtered);
              setSelectedCategory(filtered[0] || null);
            }
          }
        } else {
          console.log("📦 No location yet, trying local cache...");
          // No location provided, try local cache
          const localCategories = await getLocalCategories();
          
          if (localCategories && localCategories.length > 0) {
            console.log("✅ Found", localCategories.length, "categories in local storage");
            const filtered = filterCategoriesForLocation(localCategories);
            setCategories(filtered);
            // Auto-select first category
            setSelectedCategory(filtered[0] || null);
          } else {
            // Try localStorage cache when offline or no IndexedDB data
            const cached = typeof window !== 'undefined'
              ? localStorage.getItem('cachedCategories')
              : null;
            if (cached) {
              const cachedCategories = JSON.parse(cached);
              if (cachedCategories && cachedCategories.length > 0) {
                console.log("✅ Using cached categories from localStorage");
                const filtered = filterCategoriesForLocation(cachedCategories);
                setCategories(filtered);
                setSelectedCategory(filtered[0] || null);
                await syncCategories(filtered);
                setLoadingCategories(false);
                return;
              }
            }

            console.log("📥 No local categories found, fetching all from API...");
            try {
              const response = await fetch('/api/categories');
              if (response.ok) {
                const data = await response.json();
                console.log("📦 Categories from API:", data.data);
                const categories = data.data || [];
                const filtered = filterCategoriesForLocation(categories);
                setCategories(filtered);
                // Save to IndexedDB for offline support
                if (filtered.length > 0) {
                  await syncCategories(filtered);
                  // Also save to localStorage as backup cache
                  try { localStorage.setItem('cachedCategories', JSON.stringify(filtered)); } catch (e) {}
                  recordSyncTime();
                }
                // Auto-select first category
                if (filtered.length > 0) {
                  setSelectedCategory(filtered[0]);
                }
              } else {
                console.log("📦 Using default categories as fallback");
                const filtered = filterCategoriesForLocation(DEFAULT_CATEGORIES);
                setCategories(filtered);
                setSelectedCategory(filtered[0] || null);
              }
            } catch (fetchErr) {
              console.warn("⚠️ Fetch error, using default categories");
              const filtered = filterCategoriesForLocation(DEFAULT_CATEGORIES);
              setCategories(filtered);
              setSelectedCategory(filtered[0] || null);
            }
          }
        }
        setLoadingCategories(false);
      } catch (err) {
        console.error('❌ Failed to fetch categories:', err);
        // Fallback to default categories
        console.log("📦 Using default categories as fallback");
        const filtered = filterCategoriesForLocation(DEFAULT_CATEGORIES);
        setCategories(filtered);
        setSelectedCategory(filtered[0] || null);
        setError(null); // Clear error - we have a fallback
        setLoadingCategories(false);
      }
    };

    fetchCategories();
  }, [location, filterCategoriesForLocation, recordSyncTime]); // Re-fetch when location changes

  // Load ALL products from local DB on mount for global search
  useEffect(() => {
    const loadAllLocalProducts = async () => {
      try {
        console.log("📦 Loading all local products for search...");
        const localProducts = await getAllLocalProducts();
        const locationScopedProducts = filterProductsForLocation(localProducts);
        if (locationScopedProducts.length > 0) {
          console.log(`✅ Loaded ${locationScopedProducts.length} location-scoped products from local storage`);
          setAllProducts(locationScopedProducts);
        } else {
          console.log("📦 No local products found, will fetch on sync");
        }
      } catch (err) {
        console.error("❌ Error loading local products:", err);
      }
    };
    
    loadAllLocalProducts();
  }, [filterProductsForLocation]);

  // Fetch products when category changes (from IndexedDB ONLY - API sync is manual)
  useEffect(() => {
    if (!selectedCategory) {
      setProducts([]);
      return;
    }

    // A slow answer for a category that has been left must not replace the one on show
    let left = false;
    const show = (list) => !left && setProducts(list);
    const finish = () => !left && setLoadingProducts(false);

    const fetchProducts = async () => {
      setLoadingProducts(true);
      setError(null);
      
      try {
        const categoryId = selectedCategory._id || selectedCategory.id;
        const categoryName = selectedCategory.name;
        console.log("🛍️ Loading products for category:", categoryName, "(ID:", categoryId, ")");

        if (!location?._id) {
          console.log("📍 Waiting for active location before loading products");
          show([]);
          finish();
          return;
        }
        
        // ALWAYS try local storage first
        // Products in IndexedDB store category NAME (not ID) in the 'category' field
        // So search by name first, then fall back to ID
        let localProducts = filterProductsForLocation(await getLocalProductsByCategory(categoryName));
        
        if (!localProducts || localProducts.length === 0) {
          // Fallback: try by ID in case some products store category ID
          localProducts = filterProductsForLocation(await getLocalProductsByCategory(categoryId));
        }
        
        if (localProducts && localProducts.length > 0) {
          console.log("✅ Found", localProducts.length, "products in local storage");
          show(localProducts);
          finish();
          return; // Use local products - no API call
        }
        
        // If no local products for this category, try all local products filtered
        console.log("📦 No products for this category locally, checking all products...");
        const allLocal = filterProductsForLocation(await getAllLocalProducts());
        
        if (allLocal && allLocal.length > 0) {
          // Filter by category name OR ID
          const categoryFiltered = allLocal.filter(p => 
            p.category === categoryName || 
            p.category === categoryId ||
            p.categoryId === categoryId
          );
          
          if (categoryFiltered.length > 0) {
            console.log("✅ Filtered", categoryFiltered.length, "products from all local products");
            show(categoryFiltered);
            finish();
            return;
          }
        }
        
        // No local data at all - try localStorage cache before API
        const cachedProductsRaw = typeof window !== 'undefined'
          ? localStorage.getItem('cachedProducts')
          : null;
        if (cachedProductsRaw) {
          const cachedProducts = filterProductsForLocation(JSON.parse(cachedProductsRaw));
          if (cachedProducts && cachedProducts.length > 0) {
            console.log("✅ Using cached products from localStorage");
            await syncProducts(cachedProducts);
            setAllProducts(cachedProducts);
            const categoryFiltered = cachedProducts.filter(p =>
              p.category === categoryName ||
              p.category === categoryId ||
              p.categoryId === categoryId
            );
            // The cache only has the categories opened so far: ask the server for the others
            if (categoryFiltered.length > 0 || !isOnline) {
              show(categoryFiltered);
              finish();
              return;
            }
          }
        }

        // No local data at all - fetch the active location's products from the API when online.
        if (isOnline) {
          console.log("📥 No local products found, fetching from API (first load)...");
          let url = `/api/products?category=${encodeURIComponent(categoryId)}`;
          if (location?._id) url += `&locationId=${encodeURIComponent(location._id)}`;
          
          try {
            const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
            
            if (response.ok) {
              const data = await response.json();
              console.log("🛍️ Products from API:", data.data?.length || 0);
              show(data.data || []);
              // Save to IndexedDB for offline support
              if (data.data && data.data.length > 0) {
                await syncProducts(data.data);
                // Also save to localStorage as backup cache
                try {
                  const existingCached = JSON.parse(localStorage.getItem('cachedProducts') || '[]');
                  const merged = [...existingCached];
                  data.data.forEach(product => {
                    const idx = merged.findIndex(p => p._id === product._id);
                    if (idx >= 0) merged[idx] = product;
                    else merged.push(product);
                  });
                  localStorage.setItem('cachedProducts', JSON.stringify(merged));
                } catch (e) {}
                // Also update allProducts for search
                setAllProducts(prev => {
                  const merged = [...prev];
                  data.data.forEach(product => {
                    if (!merged.find(p => p._id === product._id)) {
                      merged.push(product);
                    }
                  });
                  return merged;
                });
              }
              recordSyncTime();
            } else {
              console.warn("API returned", response.status);
              show([]);
            }
          } catch (fetchErr) {
            console.error("❌ API fetch failed:", fetchErr.message);
            show([]);
          }
        } else {
          // Offline or user has synced before - show empty with message
          console.log("📦 No products for this category - use Sync Products to load");
          show([]);
        }
        
        finish();
      } catch (err) {
        console.error('❌ Unexpected error in fetchProducts:', err);
        show([]);
        finish();
      }
    };

    fetchProducts();
    return () => {
      left = true;
    };
  }, [selectedCategory, isOnline, location?._id, filterProductsForLocation, recordSyncTime]);

  // Manual sync button handler - syncs ALL products and categories
  const handleManualSync = async () => {
    setIsSyncing(true);
    try {
      console.log("🔄 Manual sync initiated - syncing ALL products...");
      setError(null);
      
      // Fetch and sync categories - use location filter if available
      const catUrl = location?._id 
        ? `/api/categories?location=${location._id}` 
        : '/api/categories';
      console.log("🔗 Categories API URL:", catUrl);
      
      const catResponse = await fetch(catUrl);
      if (catResponse.ok) {
        const catData = await catResponse.json();
        const fetchedCategories = catData.data || [];
        await syncCategories(fetchedCategories);
        setCategories(fetchedCategories);
        // Save categories to localStorage as backup cache
        try { localStorage.setItem('cachedCategories', JSON.stringify(fetchedCategories)); } catch (e) {}
        console.log(`✅ Categories synced: ${fetchedCategories.length} categories`);
        
        // Now fetch products for ALL categories
        let allFetchedProducts = [];
        
        for (const category of fetchedCategories) {
          const categoryId = category._id || category.id;
          console.log(`📦 Fetching products for category: ${category.name}...`);
          
          try {
            let prodUrl = `/api/products?category=${encodeURIComponent(categoryId)}`;
            if (location?._id) prodUrl += `&locationId=${encodeURIComponent(location._id)}`;
            const prodResponse = await fetch(prodUrl, { signal: AbortSignal.timeout(15000) });
            
            if (prodResponse.ok) {
              const prodData = await prodResponse.json();
              const categoryProducts = prodData.data || [];
              allFetchedProducts = [...allFetchedProducts, ...categoryProducts];
              console.log(`   ✅ ${categoryProducts.length} products for ${category.name}`);
            }
          } catch (prodErr) {
            console.warn(`   ⚠️ Failed to fetch products for ${category.name}:`, prodErr.message);
          }
        }
        
        // Save all products to IndexedDB and localStorage
        const uniqueProducts = Array.from(
          new Map(allFetchedProducts.map((product) => [String(product._id), product])).values()
        );

        if (uniqueProducts.length > 0) {
          await syncProducts(uniqueProducts);
          const locationScopedProducts = filterProductsForLocation(uniqueProducts);
          setAllProducts(locationScopedProducts);
          // Save to localStorage as backup cache for offline use
          try { localStorage.setItem('cachedProducts', JSON.stringify(uniqueProducts)); } catch (e) {}
          console.log(`✅ Total products synced: ${uniqueProducts.length}`);
          
          // Reload current category products
          if (selectedCategory) {
            const categoryId = selectedCategory._id || selectedCategory.id;
            const categoryName = selectedCategory.name;
            const categoryProducts = locationScopedProducts.filter(p => 
              p.category === categoryName ||
              p.category === categoryId || 
              p.categoryId === categoryId
            );
            setProducts(categoryProducts);
          }
        }
        
      } else {
        const errorData = await catResponse.text();
        console.error("❌ Categories API Error:", catResponse.status);
        throw new Error(`Failed to sync categories: ${catResponse.status}`);
      }
      
      recordSyncTime();
      
      // Also sync pending transactions and till closes if online
      if (getOnlineStatus()) {
        console.log("🔄 Syncing pending transactions and till closes...");
        try {
          await syncPendingTransactions();
          await syncPendingTillCloses();
          console.log("✅ Pending data synced");
        } catch (err) {
          console.error('⚠️ Error syncing pending data:', err);
        }
      }
      
      console.log("✅ Manual sync complete");
    } catch (err) {
      console.error('❌ Manual sync failed:', err);
      setError(`Sync failed: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Keep ref updated for event listener
  handleManualSyncRef.current = handleManualSync;

  // Handle search button click - apply search filter
  const handleSearchClick = () => {
    const value = searchTerm.trim();
    setAppliedSearch(value);
    setSearchTerm(value);
    setShowSearchKeyboard(false);
  };

  // What the chosen category, or the search, shows
  const searched = appliedSearch.toLowerCase();
  const matches = (product) => product.name.toLowerCase().includes(searched) || product.description?.toLowerCase().includes(searched);
  const chosenProducts = appliedSearch ? (allProducts.length > 0 ? allProducts : products).filter(matches) : products;
  // With the stock and price of the location this till is at
  const shownProducts = chosenProducts.map((product) => atLocation(product, location?._id));

  // Rooms are on show: bring their guests up to date
  const showsRooms = !showPaymentPanel && hotel.atHotel && shownProducts.some(isRoomProduct);
  const reloadRooms = hotel.reload;
  useEffect(() => {
    if (showsRooms) reloadRooms();
  }, [showsRooms, reloadRooms]);

  return (
    <div className="flex flex-col h-full bg-neutral-50 overflow-hidden text-sm sm:text-base">
      {/* Error Display */}
      {error && (
        <div className="bg-red-50 border-b border-red-200 px-2 py-1.5 sm:px-3 sm:py-2 flex items-center justify-between flex-shrink-0">
          <span className="text-xs sm:text-sm text-red-700">{error}</span>
          <button
            onClick={() => setError(null)}
            className="text-red-500 hover:text-red-700 font-bold"
          >
            ✕
          </button>
        </div>
      )}
      
      {/* Customer/Promotion Indicator Banner */}
      {activeCart.customer && (
        <div className="bg-gradient-to-r from-purple-600 to-purple-700 text-white px-2 py-1.5 sm:px-3 sm:py-2 flex items-center justify-between flex-shrink-0 shadow-md">
          <div className="flex items-center gap-2">
            <span className="text-lg sm:text-xl">👤</span>
            <div>
              <div className="font-bold text-sm sm:text-base">
                {activeCart.customer.name}
                <span className="ml-2 px-1.5 py-0.5 bg-white/20 rounded text-xs">
                  {activeCart.customer.type || 'Customer'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
      
      {!showPaymentPanel && (
        <>
          {/* Sync Button + Status Bar */}
          <div className="bg-white border-b border-neutral-200 px-2 py-1.5 sm:px-3 sm:py-2 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-1.5">
              {/* Online Status */}
              <div className={`flex items-center gap-1 px-2 py-1 rounded ${isOnline ? 'bg-green-50' : 'bg-neutral-100'}`}>
                <FontAwesomeIcon 
                  icon={isOnline ? faWifi : faX} 
                  className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isOnline ? 'text-green-600' : 'text-neutral-400'}`} 
                />
                <span className={`text-[11px] sm:text-xs font-semibold ${isOnline ? 'text-green-700' : 'text-neutral-600'}`}>
                  {isOnline ? 'Online' : 'Offline'}
                </span>
              </div>

              {/* Last Sync Time */}
              {lastSyncTime && (
                <span className="text-[11px] sm:text-xs text-neutral-500">
                  Last sync: {lastSyncTime.toLocaleTimeString()}
                </span>
              )}
            </div>
            
            {/* Sync Button */}
            <button
              onClick={handleManualSync}
              disabled={isSyncing || !isOnline}
              className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 sm:py-2 bg-primary-600 text-white text-[11px] sm:text-xs font-semibold rounded hover:bg-primary-700 disabled:bg-neutral-400 disabled:cursor-not-allowed transition-colors duration-base min-h-9 sm:min-h-10"
            >
              <FontAwesomeIcon icon={faSyncAlt} className={isSyncing ? 'animate-spin' : ''} />
              {isSyncing ? 'Syncing...' : 'Sync Products'}
            </button>
          </div>

          {/* Search Bar - Redesigned */}
          <div className="bg-white border-b-2 border-primary-200 px-2 py-1.5 sm:px-3 sm:py-2 flex-shrink-0 shadow-sm">
            <div className="relative flex gap-1.5">
              <div className="relative flex-1">
                <FontAwesomeIcon 
                  icon={faSearch} 
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary-500"
                />
                <input
                  type="text"
                  placeholder="Search products or categories..."
                  value={searchTerm}
                  readOnly
                  onClick={() => setShowSearchKeyboard(true)}
                  onFocus={() => setShowSearchKeyboard(true)}
                  className="w-full pl-8 pr-3 py-1.5 sm:py-2 text-xs sm:text-sm border border-neutral-200 rounded-lg focus:outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-200 transition-all font-medium"
                />
              </div>
              <button
                onClick={() => {
                  if (!searchTerm.trim()) {
                    setShowSearchKeyboard(true);
                    return;
                  }
                  handleSearchClick();
                }}
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-primary-500 hover:bg-primary-600 text-white font-bold rounded-lg text-xs sm:text-sm transition-colors duration-base flex items-center gap-1.5"
              >
                <FontAwesomeIcon icon={faSearch} className="w-4 h-4" />
                <span className="hidden md:inline">Search</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Payment Panel - Full Content Side */}
      {showPaymentPanel && (
        <div className="flex-1 overflow-y-auto p-1.5 sm:p-2">
          <PaymentPanel />
        </div>
      )}

      {/* Categories + Products - SCROLLABLE SECTION */}
      {!showPaymentPanel && (
        <div className="flex-1 overflow-y-auto p-1.5 sm:p-2">
        {/* Category Grid */}
        <div className="mb-3">
          <div className="text-sm sm:text-base font-bold text-neutral-800 mb-2 px-1">CATEGORIES</div>
          {loadingCategories ? (
            <div className="flex items-center justify-center py-6">
              <div className="text-center">
                <div className="w-10 h-10 bg-cyan-600 rounded-full flex items-center justify-center mx-auto mb-2 shadow-md">
                  <div className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent"></div>
                </div>
                <div className="text-cyan-700 font-semibold text-xs">Loading categories...</div>
                <div className="w-24 h-1 bg-cyan-100 rounded-full mx-auto mt-2 overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-cyan-400 to-green-400 rounded-full animate-pulse" style={{ width: '50%' }}></div>
                </div>
              </div>
            </div>
          ) : (
            <CardGrid kind="categoryCards" settings={settings}>
              {categories.map((category) => {
                const key = String(category._id || category.id || category.name);
                return (
                  <CategoryCard
                    key={`${key}-${pictureRound}`}
                    category={category}
                    pictures={settings.categoryCards.pictures}
                    selected={Boolean(selectedCategory) && key === String(selectedCategory._id || selectedCategory.id || selectedCategory.name)}
                    onClick={() => {
                      setSelectedCategory(category);
                      setAppliedSearch('');
                      setSearchTerm('');
                    }}
                  />
                );
              })}
            </CardGrid>
          )}
        </div>

        {/* Product List - Category view or Search Results */}
        {(selectedCategory || appliedSearch) && (
          <div className="bg-white rounded-lg border-2 border-primary-200 p-2 sm:p-3 mt-2 sm:mt-3">
            <div className="mb-2 sm:mb-3">
              <div className="text-sm sm:text-base font-bold text-neutral-900">{appliedSearch ? `Search: ${appliedSearch}` : selectedCategory.name}</div>
              {showsRooms && <RoomsSummary />}
            </div>
            {loadingProducts ? (
              <div className="flex items-center justify-center py-6">
                <div className="text-center">
                  <div className="w-10 h-10 bg-cyan-600 rounded-full flex items-center justify-center mx-auto mb-2 shadow-md">
                    <div className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent"></div>
                  </div>
                  <div className="text-cyan-700 font-semibold text-xs">Loading products...</div>
                  <div className="w-24 h-1 bg-cyan-100 rounded-full mx-auto mt-2 overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-cyan-400 to-green-400 rounded-full animate-pulse" style={{ width: '50%' }}></div>
                  </div>
                </div>
              </div>
            ) : shownProducts.length > 0 ? (
              <CardGrid kind="productCards" settings={settings}>
                {shownProducts.map((product) => {
                  const id = product._id || product.id;
                  const card = { product, look: settings.productCards, online: isOnline, onClick: () => handleProductSelect(product) };
                  return isRoomProduct(product) ? (
                    <RoomCard key={`${id}-${pictureRound}`} {...card} room={hotel.roomOf(id)} />
                  ) : (
                    <ProductCard key={`${id}-${pictureRound}`} {...card} />
                  );
                })}
              </CardGrid>
            ) : (
              <div className="text-xs text-gray-500 py-2 text-center">
                {appliedSearch ? 'No products match your search' : 'No products in this category'}
              </div>
            )}
          </div>
        )}

        {/* Empty State */}
        {!selectedCategory && !appliedSearch && (
          <div className="flex items-center justify-center text-gray-400 text-center py-6">
            <div>
              <div className="text-2xl mb-1">📦</div>
              <div className="text-xs">Select a category above</div>
            </div>
          </div>
        )}
        </div>
      )}

      <AlphaKeyboardModal
        isOpen={showSearchKeyboard}
        value={searchTerm}
        title="Search Products"
        placeholder="Search products or categories..."
        onChange={(value) => {
          setSearchTerm(value);
          if (!value.trim()) {
            setAppliedSearch('');
          }
        }}
        onClose={() => setShowSearchKeyboard(false)}
        onSubmit={handleSearchClick}
      />
    </div>
  );
}
