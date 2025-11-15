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

OpenAPI.BASE = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:11589";

registerPlugins(app);

app.mount("#app");
