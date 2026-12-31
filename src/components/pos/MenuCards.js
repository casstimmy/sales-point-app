/**
 * MENU's cards: categories, products and hotel rooms. Their sizes, gaps and how many fit in a row come
 * from System Settings (CardGrid sets them, the cards multiply by them), which shows these same cards
 * as its preview.
 */
import { useState } from "react";
import Image from "next/image";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBaby,
  faBed,
  faBook,
  faBreadSlice,
  faCookie,
  faHeart,
  faLeaf,
  faShirt,
  faSnowflake,
  faSoap,
  faUtensils,
  faWineGlass,
} from "@fortawesome/free-solid-svg-icons";
import { gridLook } from "../../lib/cardLook";
import { shortDay, todayKey } from "../../lib/dayKeys";
import { normalizeRoomStatus } from "../../lib/roomReservations";

const naira = (value) => `₦${Math.round(value || 0).toLocaleString()}`;

/* ------------------------------------------------------------------ pictures and icons */

const CATEGORY_COLORS = {
  Bakery: "from-amber-500 to-amber-600",
  Drinks: "from-blue-500 to-blue-600",
  Food: "from-orange-500 to-orange-600",
  Hotel: "from-purple-500 to-purple-600",
  Wine: "from-red-500 to-red-600",
};

const CATEGORY_ICONS = {
  bakery: faBreadSlice,
  bread: faBreadSlice,
  drinks: faWineGlass,
  drink: faWineGlass,
  beverage: faWineGlass,
  beverages: faWineGlass,
  food: faUtensils,
  hotel: faBed,
  room: faBed,
  rooms: faBed,
  wine: faWineGlass,
  wines: faWineGlass,
  baby: faBaby,
  babies: faBaby,
  cookie: faCookie,
  cookies: faCookie,
  cleaning: faSoap,
  beauty: faHeart,
  frozen: faSnowflake,
  clothing: faShirt,
  fashion: faShirt,
  natural: faLeaf,
  books: faBook,
};

const iconKey = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/^fa[srlbd]?[-_]/, "")
    .replace(/[\s_-]+/g, "")
    .trim();

const firstText = (values) => (values.find((value) => typeof value === "string" && value.trim()) || "").trim();

/** A category's own setting, which older ones keep in a list of properties. */
function categoryProperty(category, names) {
  const wanted = names.map(iconKey);
  for (const property of Array.isArray(category?.properties) ? category.properties : []) {
    if (!property || typeof property !== "object" || !wanted.includes(iconKey(property.name || property.key || property.label))) continue;
    const value = firstText([property.value, property.val, property.text, property.url, property.values?.[0]]);
    if (value) return value;
  }
  return "";
}

const categoryPicture = (category) => {
  const image = category?.images?.[0];
  return firstText([
    image?.thumb,
    image?.full,
    image?.url,
    category?.image,
    category?.imageUrl,
    category?.thumbnail,
    categoryProperty(category, ["image", "imageUrl", "thumbnail", "iconImage", "iconUrl"]),
  ]);
};

const categoryIcon = (category) =>
  CATEGORY_ICONS[iconKey(category?.icon || category?.iconName || categoryProperty(category, ["icon", "iconName"]))] || CATEGORY_ICONS[iconKey(category?.name)] || faBook;

const productPicture = (product) => {
  const image = product?.images?.[0];
  return firstText([
    image?.thumb,
    image?.thumbnail,
    image?.small,
    image?.medium,
    image?.url,
    image?.secure_url,
    product?.thumbnail,
    product?.imageUrl,
    product?.image,
    image?.full,
  ]);
};

// Small already, or on the store's own picture host
const alreadySmall = (src) => /_thumb\.|image-bucket-admin\.s3\.amazonaws\.com/i.test(src);

/* ------------------------------------------------------------------ the grid */

/** kind: "categoryCards" or "productCards", the names of their settings. */
export const CardGrid = ({ kind, settings, children }) => (
  <div className="card-grid" style={gridLook(kind, settings[kind])}>
    {children}
  </div>
);

/* ------------------------------------------------------------------ cards */

export function CategoryCard({ category, selected = false, pictures = true, onClick }) {
  const [failed, setFailed] = useState(false);
  const picture = pictures && !failed && categoryPicture(category);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`relative h-[calc(5rem*var(--size))] transform touch-manipulation overflow-hidden rounded-lg shadow-md transition-all duration-base hover:scale-105 hover:shadow-lg sm:h-[calc(7rem*var(--size))] ${selected ? "ring-4 ring-primary-500" : ""}`}
    >
      {picture ? (
        <>
          <Image src={picture} alt="" fill sizes="(max-width: 640px) 50vw, (max-width: 1280px) 20vw, 180px" quality={68} unoptimized={alreadySmall(picture)} className="object-cover" onError={() => setFailed(true)} />
          <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/40 to-black/20" />
        </>
      ) : (
        <span className={`absolute inset-0 bg-gradient-to-br opacity-90 ${CATEGORY_COLORS[category.name] || "from-neutral-500 to-neutral-600"}`} />
      )}
      <span className="relative flex h-full flex-col items-center justify-center p-1.5 text-center text-white sm:p-2">
        {pictures && !picture && <FontAwesomeIcon icon={categoryIcon(category)} className="mb-1.5 h-[calc(1.5rem*var(--size))] w-[calc(1.5rem*var(--size))] sm:h-[calc(2rem*var(--size))] sm:w-[calc(2rem*var(--size))]" />}
        <span className="line-clamp-2 font-bold leading-tight scaled-sm sm:scaled-base">{category.name}</span>
      </span>
    </button>
  );
}

function Picture({ src, icon = null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative flex w-[calc(3.5rem*var(--size))] shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br from-gray-50 to-gray-100 sm:w-[calc(4rem*var(--size))]">
      {src && !failed ? (
        <Image src={src} alt="" fill sizes="96px" quality={62} unoptimized={alreadySmall(src)} className="object-cover" onError={() => setFailed(true)} />
      ) : icon ? (
        <FontAwesomeIcon icon={icon} className="h-6 w-6 text-gray-400" />
      ) : (
        <span aria-hidden="true" className="text-xl">
          📦
        </span>
      )}
    </span>
  );
}

/** Picture beside the name and a badge, anything more below them, and a bar along the bottom. */
function Card({ picture, name, badge, badgeClass, bar, barClass, edge = "border-gray-200 hover:border-cyan-400", onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full min-w-0 touch-manipulation flex-col overflow-hidden rounded border bg-white shadow-sm transition-all hover:shadow-md active:scale-[0.98] ${edge}`}
    >
      <span className="flex min-h-[calc(3.5rem*var(--size))] w-full flex-1 sm:min-h-[calc(4rem*var(--size))]">
        {picture}
        <span className="flex min-w-0 flex-1 flex-col justify-between p-1 text-center">
          <span className="line-clamp-2 font-bold leading-tight text-gray-800 scaled-2xs sm:scaled-xs">{name}</span>
          {badge && (
            <span className="mt-0.5 flex justify-end">
              <span className={`rounded px-1 py-0.5 font-bold scaled-2xs sm:scaled-xs ${badgeClass}`}>{badge}</span>
            </span>
          )}
        </span>
      </span>
      {children}
      <span className={`block w-full px-2 py-1 text-center font-black text-white scaled-sm sm:scaled-base ${barClass}`}>{bar}</span>
    </button>
  );
}

const PRICE_BAR = "bg-gradient-to-r from-cyan-500 to-cyan-600";

const stockColor = (quantity) => {
  if (quantity <= 0) return "bg-red-100 text-red-700";
  return quantity <= 5 ? "bg-yellow-100 text-yellow-700" : "bg-green-100 text-green-700";
};

/** look: the productCards settings. online: pictures need the internet. */
export function ProductCard({ product, look, online = true, onClick }) {
  const { quantity } = product;
  return (
    <Card
      onClick={onClick}
      picture={look.pictures && <Picture src={online ? productPicture(product) : ""} />}
      name={product.name}
      badge={look.stock && quantity !== undefined && (quantity <= 0 ? "Out" : `${parseFloat(Number(quantity).toFixed(2))}`)}
      badgeClass={stockColor(quantity)}
      bar={naira(product.salePriceIncTax)}
      barClass={PRICE_BAR}
    />
  );
}

const ROOM_STATES = {
  available: { label: "Free", badge: "bg-emerald-100 text-emerald-900" },
  part: { label: "Part taken", badge: "bg-amber-200 text-amber-950", edge: "border-amber-400" },
  reserved: { label: "Held", badge: "bg-amber-200 text-amber-950", edge: "border-amber-400" },
  occupied: { label: "In use", badge: "bg-cyan-700 text-white", edge: "border-cyan-600" },
  overdue: { label: "Late to leave", badge: "bg-red-600 text-white", edge: "border-red-500" },
};

const roomDates = (room) => {
  const { checkIn, checkOut } = room.guest;
  if (room.status !== "occupied") return checkIn === todayKey() ? "Arrives today" : `Expected ${shortDay(checkIn)}`;
  if (room.leavingToday) return "Leaves today";
  return room.overdue ? `Should have left ${shortDay(checkOut)}` : `Until ${shortDay(checkOut)}`;
};

const roomBar = (room) => {
  if (room.takenWithFlat) return [`With ${room.flat.name}`, "bg-gray-600"];
  if (room.stay?.owes) return [room.stay.due > 0 ? `Owes ${naira(room.stay.due)}` : "Not paid", "bg-red-600"];
  return room.stay || room.paidBefore ? ["Paid", "bg-emerald-700"] : ["No payment recorded", "bg-gray-600"];
};

/** room: the room at the hotel desk, with its guest. Without it (offline), only whether it is taken. */
export function RoomCard({ product, room, look, online = true, onClick }) {
  const status = room?.status || normalizeRoomStatus(product.roomStatus);
  const partTaken = status === "available" && (room || product).takenInside?.length > 0;
  const state = ROOM_STATES[partTaken ? "part" : status === "occupied" && room?.overdue ? "overdue" : status];
  const [bar, barClass] = room?.guest ? roomBar(room) : [naira(room?.price ?? product.salePriceIncTax), PRICE_BAR];
  const flatNote = room?.isFlat ? `Whole flat, ${room.inside.length} ${room.inside.length === 1 ? "room" : "rooms"}` : room?.flat && !room.takenWithFlat ? `In ${room.flat.name}` : "";
  return (
    <Card
      onClick={onClick}
      picture={look.pictures && <Picture src={online ? productPicture(product) : ""} icon={faBed} />}
      name={product.name}
      badge={state.label}
      badgeClass={state.badge}
      edge={state.edge}
      bar={bar}
      barClass={barClass}
    >
      {(room?.guest || room?.next || flatNote) && (
        <span className="block w-full border-t border-gray-100 px-2 py-1 text-left leading-tight text-gray-700 scaled-xs">
          {flatNote && <span className="block truncate text-gray-600">{flatNote}</span>}
          {room.guest && (
            <>
              <span className="block truncate font-bold text-gray-900">{room.guest.name || "Name not entered"}</span>
              <span className="block">{roomDates(room)}</span>
            </>
          )}
          {room.next && (
            <span className="block truncate text-gray-600">
              Next: {room.next.guestName}, {shortDay(room.next.checkIn)}
            </span>
          )}
        </span>
      )}
    </Card>
  );
}
