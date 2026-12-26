// Font Awesome's styles come with ours, before them: the ones it adds by itself are dropped when the
// page changes, and icons without a size of their own then grow
import { config } from "@fortawesome/fontawesome-svg-core";
import "@fortawesome/fontawesome-svg-core/styles.css";
import "../styles/globals.css";
import Head from "next/head";
import { useEffect } from "react";
import Layout from "@/src/components/layout/Layout";
import { StaffProvider } from "@/src/context/StaffContext";
import POSErrorBoundary from "@/src/components/common/POSErrorBoundary";
import { getUiSettings } from "@/src/lib/uiSettings";
import { ToastContainer } from "@/src/components/common/Toast";
import { ConfirmDialogContainer } from "@/src/components/common/ConfirmDialog";
import PrintPreview from "@/src/components/common/PrintPreview";
import { refreshOfflineCredentials } from "@/src/lib/offlinePin";

// How often a till that stays online re-downloads the staff passcode list.
const OFFLINE_CREDENTIALS_REFRESH_MS = 30 * 60 * 1000;

config.autoAddCss = false;

export default function App({ Component, pageProps }) {
  // Register service worker for offline support
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker
        .register('/sw.js')
        .then((registration) => {
          console.log('✅ Service Worker registered:', registration.scope);
        })
        .catch((error) => {
          console.error('❌ Service Worker registration failed:', error);
        });
    }
  }, []);

  // Keep the staff passcode list on this till up to date, so every staff member
  // can sign in offline: when the app opens, when the internet comes back, and
  // every 30 minutes while online.
  useEffect(() => {
    const refresh = () => {
      void refreshOfflineCredentials();
    };
    refresh();
    window.addEventListener("online", refresh);
    const timer = window.setInterval(refresh, OFFLINE_CREDENTIALS_REFRESH_MS);
    return () => {
      window.removeEventListener("online", refresh);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const applyContentScale = (settings) => {
      const rawScale = Number(settings?.system?.contentScale || 100);
      const clamped = Math.min(150, Math.max(60, rawScale));
      const scale = clamped / 100;

      if (document?.documentElement) {
        document.documentElement.style.setProperty('--content-scale', String(scale));
        document.documentElement.style.fontSize = `${scale * 16}px`;
        // Text sizes are in pixels, so they have a scale of their own (tailwind.config.js)
        const textScale = Math.min(150, Math.max(80, Number(settings?.system?.textScale) || 100)) / 100;
        document.documentElement.style.setProperty('--text-scale', String(textScale));
      }
    };

    const applyFromStoredSettings = () => {
      try {
        applyContentScale(getUiSettings());
      } catch (err) {
        applyContentScale({ system: { contentScale: 100 } });
      }
    };

    const handleUiSettingsUpdate = (event) => {
      applyContentScale(event?.detail || getUiSettings());
    };

    applyFromStoredSettings();
    window.addEventListener("uiSettings:updated", handleUiSettingsUpdate);

    return () => {
      window.removeEventListener("uiSettings:updated", handleUiSettingsUpdate);
      if (document?.documentElement) {
        document.documentElement.style.removeProperty('--content-scale');
        document.documentElement.style.removeProperty('--text-scale');
        document.documentElement.style.fontSize = '';
      }
    };
  }, []);

  return (
    <StaffProvider>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <meta name="googlebot" content="noindex" />
        <meta name="google" content="notranslate" />
        <meta name="theme-color" content="#0891b2" />
        
        {/* PWA Manifest */}
        <link rel="manifest" href="/manifest.json" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="POS" />

        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
        <link rel="mask-icon" href="/safari-pinned-tab.svg" color="#5bbad5" />
        <meta name="msapplication-TileColor" content="#000000" />
        <meta name="msapplication-config" content="/browserconfig.xml" />

        <title>St Michael’s Sales Point App</title>
        <meta name="description" content="Best products at the best prices!" />
        <link rel="icon" href="/favicon.ico" />
      </Head>

      <POSErrorBoundary>
        <Layout>
          <Component {...pageProps} />
        </Layout>
      </POSErrorBoundary>
      <ToastContainer />
      <ConfirmDialogContainer />
      <PrintPreview />
    </StaffProvider>
  );
}
