// Notificaciones push de verdad: un aviso que llega aunque la app esté cerrada o la pestaña no esté
// abierta, en este navegador/aparato concreto (no es un ajuste de la cuenta — cada aparato se
// suscribe por su cuenta, igual que WhatsApp Web o cualquier app con notificaciones). Ver
// server/push.ts para el porqué del cifrado y el alcance de qué manda un aviso hoy (solo mensajes
// nuevos de chat 1 a 1, sin el texto del mensaje en el propio aviso, solo "Nuevo mensaje de...").
import { api } from './core.js';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && window.isSecureContext;

function urlBase64ToUint8Array(base64url) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** Estado actual en este navegador: si el permiso está concedido y hay una suscripción activa. */
export async function pushStatus() {
  if (!supported()) return { supported: false, permission: 'unsupported', subscribed: false };
  const permission = Notification.permission;
  if (permission !== 'granted') return { supported: true, permission, subscribed: false };
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return { supported: true, permission, subscribed: !!sub };
  } catch { return { supported: true, permission, subscribed: false }; }
}

export async function enablePush() {
  if (!supported()) throw new Error('Este navegador no admite notificaciones push');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Bloqueaste los avisos para esta app en el navegador — actívalos en los ajustes del sitio para encenderlos aquí.' : 'No se concedió el permiso');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { key } = await api('GET', '/api/push/vapid-public-key');
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
  }
  const json = sub.toJSON();
  await api('POST', '/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
  return true;
}

export async function disablePush() {
  if (!supported()) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  await api('POST', '/api/push/unsubscribe', { endpoint }).catch(() => {});
}

/** Al cambiar de cuenta, si este aparato ya recibía avisos los pasa a recibir la cuenta en uso. */
export async function movePush() {
  if (!supported() || Notification.permission !== 'granted') return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  const { endpoint, keys } = sub.toJSON();
  await api('POST', '/api/push/subscribe', { endpoint, keys });
}
