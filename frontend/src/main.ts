/**
 * main.ts
 *
 * Bootstraps Vuetify and other plugins then mounts the App`
 */

// Components
import App from "./App.vue";

// Composables
import { createApp } from "vue";

// Plugins
import { registerPlugins } from "@/plugins";

// API client
import { OpenAPI } from "@/client";

// Styles
import "unfonts.css";

const app = createApp(App);

OpenAPI.BASE = import.meta.env.DEV
  ? import.meta.env.VITE_BASE_URL
  : window.location.origin;

registerPlugins(app);

app.mount("#app");
