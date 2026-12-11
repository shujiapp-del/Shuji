// Visibilidad/promoción de pago para perfiles y grupos (punto 2 del 17-nov, ya decidido): aparecer
// antes en sugeridos/búsqueda/Comunidades durante un tiempo, siempre marcado con claridad
// ("Patrocinado") — nunca infla el conteo real de seguidores/visitas, que sigue siendo auténtico
// (decidido el 17-nov: nada de seguidores o visitas falsos vendidos por la propia app).
// Los pagos reales NO están conectados: en modo prueba se activa gratis para probar el diseño,
// igual que Premium (ver server/premium.ts) — al conectar un cobro real, la comprobación del
// servidor llamará a `grantPromotion`/`grantGroupPromotion` en lugar de las rutas de prueba.
export const PROMO_DAY_MS = 86_400_000;

export const PROMO_PLANS = [
  { id: "promo-3", label: "3 días", days: 3, price: "1,99 €" },
  { id: "promo-7", label: "7 días", days: 7, price: "3,99 €" },
  { id: "promo-30", label: "30 días", days: 30, price: "12,99 €", saveLabel: "El más usado" },
];

type Promotable = { promoted_until?: number | null } | null | undefined;
export const isPromoted = (row: Promotable) => !!row && (row.promoted_until ?? 0) > Date.now();
export const promoDays = (planId: unknown) => PROMO_PLANS.find((p) => p.id === planId)?.days ?? null;
