export const TAMIL_ARTISTS = Object.freeze([
  { name: "Anirudh Ravichander", tag: "Rockstar Composer", initials: "AR", gradient: "linear-gradient(135deg, #F45D43, #C21842)" },
  { name: "A.R. Rahman", tag: "Oscar Legend", initials: "ARR", gradient: "linear-gradient(135deg, #3D233C, #C21842)" },
  { name: "Yuvan Shankar Raja", tag: "U1 Drugs", initials: "U1", gradient: "linear-gradient(135deg, #C21842, #F45D43)" },
  { name: "Ilaiyaraaja", tag: "Isaignani", initials: "IR", gradient: "linear-gradient(135deg, #8D2C2C, #3D233C)" },
  { name: "Harris Jayaraj", tag: "Melody King", initials: "HJ", gradient: "linear-gradient(135deg, #DF4A30, #7B1FA2)" },
  { name: "G.V. Prakash Kumar", tag: "Composer & Singer", initials: "GVP", gradient: "linear-gradient(135deg, #F45D43, #3D233C)" },
  { name: "Santhosh Narayanan", tag: "SaNa Beats", initials: "SN", gradient: "linear-gradient(135deg, #1E1B24, #F45D43)" },
  { name: "Sid Sriram", tag: "Soulful Voice", initials: "SS", gradient: "linear-gradient(135deg, #C21842, #3D233C)" },
  { name: "Havoc Brothers", tag: "Indie & Love", initials: "HB", gradient: "linear-gradient(135deg, #D84315, #C21842)" },
  { name: "Hiphop Tamizha", tag: "Hip-Hop & Energy", initials: "HHT", gradient: "linear-gradient(135deg, #F45D43, #880E4F)" },
  { name: "Vijay Antony", tag: "Mass & Vibe", initials: "VA", gradient: "linear-gradient(135deg, #4A148C, #F45D43)" },
  { name: "D. Imman", tag: "Folk & Melody", initials: "DI", gradient: "linear-gradient(135deg, #E64A19, #3D233C)" },
  { name: "Shreya Ghoshal", tag: "Golden Voice", initials: "SG", gradient: "linear-gradient(135deg, #AD1457, #F45D43)" },
  { name: "S.P. Balasubrahmanyam", tag: "Evergreen SPB", initials: "SPB", gradient: "linear-gradient(135deg, #3D233C, #F45D43)" }
]);

export function findCuratedArtist(name) {
  const target = String(name || "").trim().toLocaleLowerCase();
  if (!target) return null;
  return TAMIL_ARTISTS.find((a) => a.name.toLocaleLowerCase() === target) ||
    TAMIL_ARTISTS.find((a) => target.includes(a.name.toLocaleLowerCase()) || a.name.toLocaleLowerCase().includes(target)) ||
    null;
}

export function artistInitials(name) {
  const curated = findCuratedArtist(name);
  if (curated) return curated.initials;
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "♪";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

export function artistGradient(name) {
  const curated = findCuratedArtist(name);
  if (curated) return curated.gradient;
  const palettes = [
    "linear-gradient(135deg, #F45D43, #C21842)",
    "linear-gradient(135deg, #3D233C, #C21842)",
    "linear-gradient(135deg, #DF4A30, #3D233C)",
    "linear-gradient(135deg, #C21842, #7B1FA2)",
    "linear-gradient(135deg, #E64A19, #880E4F)"
  ];
  let hash = 0;
  const s = String(name || "");
  for (let i = 0; i < s.length; i += 1) hash = ((hash << 5) - hash) + s.charCodeAt(i);
  return palettes[Math.abs(hash) % palettes.length];
}
