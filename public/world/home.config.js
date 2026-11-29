import { boot } from "./world/island-data.js";

const config = {
  name: "成长小岛",
  skin: boot.style.skin === "classic" ? "" : `assets/skins/${boot.style.skin}.png`,
  languages: ["zh"],
  weather: null,
  start: { weather: "clear", time: "day" },
  dock: ["tasks", "jar", "rewards", "tower", "fishing", "mobs", "badges", "garden", "studio", "home"],
  mailbox: { endpoint: "", email: "", turnstileSitekey: "" },
  portal: { directory: [] },
  plugins: ["growth-island"],
  badge: false,
};

export { config as default };
