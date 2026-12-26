// Emojis para la barra de escribir (en el ordenador no hay teclado de emojis a mano) y los que más usas.
const KEY = 'shuji-emojis';
const split = (s) => s.split(' ');
export const EMOJI_GROUPS = [
  ['Caras', split('😀 😃 😄 😁 😅 😂 🤣 🥲 😊 🙂 🙃 😉 😌 😍 🥰 😘 😋 😜 🤪 🤗 🤭 🫢 🤔 🫡 😐 😑 😶 😏 😒 🙄 😬 😴 🤤 😪 😷 🤒 🤢 🤧 🥵 🥶 😵 🤯 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😳 🥺 🥹 😨 😰 😥 😢 😭 😱 😖 😩 😤 😡 🤬 😈 💀 👻 🤡 💩')],
  ['Gestos', split('👍 👎 👌 🤌 ✌️ 🤞 🫶 🤟 🤙 👈 👉 👆 👇 ☝️ ✋ 👋 👏 🙌 🤝 🙏 💪 ✍️ 💅 👀 👂 👶 🧑 👩 👨 👵 👴 🙋 🙆 🙅 🤷 🤦 💃 🕺 🏃 🚶')],
  ['Corazones', split('❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❤️‍🔥 💕 💞 💓 💗 💖 💘 💝 💋 💯 ✨ ⭐ 🌟 💫 🔥 💥 🎉 🎊 🎁 🎂 🏆 🥇')],
  ['Animales y naturaleza', split('🐶 🐱 🐭 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🦆 🦉 🐝 🦋 🐢 🐙 🐬 🐳 🌸 🌹 🌻 🌲 🌴 🍀 🍁 🌍 🌙 ☀️ ⛅ 🌧️ ⛈️ ❄️ 🌈 🌊')],
  ['Comida', split('🍎 🍌 🍉 🍇 🍓 🍒 🥑 🍅 🌽 🍞 🧀 🍳 🥞 🍔 🍟 🍕 🌭 🌮 🥗 🍝 🍣 🍦 🍩 🍪 🍫 🍿 ☕ 🧃 🥤 🍺 🍷 🥂')],
  ['Cosas y lugares', split('⚽ 🏀 🎾 🎮 🎲 🎸 🎤 🎧 🎬 📷 📱 💻 📚 ✏️ 💡 🔑 💰 🛒 🎒 👕 👟 🚗 🚌 🚲 ✈️ 🚀 🏠 🏖️ 🏔️ ⛺ ⏰ ✅ ❌ ❓ ❗ 🔔')],
];
export const recentEmojis = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]').slice(0, 16); } catch { return []; } };
export function rememberEmoji(e) {
  try { localStorage.setItem(KEY, JSON.stringify([e, ...recentEmojis().filter((x) => x !== e)].slice(0, 16))); } catch { /* sin almacenamiento, no pasa nada */ }
}
