<template>
  <v-app>
    <!-- Navigation Drawer (Fixed, no collapse) -->
    <v-navigation-drawer v-model="drawer" permanent color="surface" class="nav-drawer">
      <!-- Header -->
      <div class="d-flex align-center pa-4">
        <!-- <v-icon icon="mdi-rocket-launch" color="primary" class="mr-2"></v-icon> -->
        <span class="text-h6 font-weight-bold">Pushikoo</span>
      </div>

      <v-divider></v-divider>

      <!-- Navigation Items -->
      <div class="nav-items pa-2">
        <div v-for="item in navItems" :key="item.to" class="nav-item"
          :class="{ 'nav-item--active': route.path === item.to }" @click="router.push(item.to)">
          <v-icon :icon="item.icon" size="20"></v-icon>
          <span class="nav-item-text">{{ item.title }}</span>
        </div>
      </div>

      <!-- Footer -->
      <template v-slot:append>
        <v-divider></v-divider>
        <div class="pa-2">
          <div class="nav-item" @click="toggleTheme">
            <v-icon icon="mdi-theme-light-dark" size="20"></v-icon>
            <span class="nav-item-text">Theme</span>
            <v-chip size="x-small" :color="isDark ? 'warning' : 'info'" variant="tonal" class="ml-auto">
              {{ isDark ? 'Dark' : 'Light' }}
            </v-chip>
          </div>
          <div class="nav-item nav-item--danger" @click="handleLogout">
            <v-icon icon="mdi-logout" size="20"></v-icon>
            <span class="nav-item-text">Logout</span>
          </div>
        </div>
      </template>
    </v-navigation-drawer>

    <!-- App Bar -->
    <v-app-bar flat color="surface">
      <v-app-bar-nav-icon @click="drawer = !drawer" v-if="$vuetify.display.mobile"></v-app-bar-nav-icon>

      <v-app-bar-title class="d-flex align-center">
        <span class="text-h6 font-weight-bold">
          {{ currentPageTitle }}
        </span>
      </v-app-bar-title>

      <v-spacer></v-spacer>

      <v-btn icon="mdi-bell-outline" variant="text" class="mr-2"></v-btn>
    </v-app-bar>

    <!-- Main Content with scroll -->
    <v-main class="bg-background" style="overflow-y: auto;">
      <v-container fluid class="pa-6">
        <router-view v-slot="{ Component }">
          <keep-alive :max="10">
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </v-container>
    </v-main>

    <!-- Global Snackbar for notifications -->
    <v-snackbar v-model="snackbar.show" :color="snackbar.color" :timeout="snackbar.timeout" location="top right"
      rounded="lg">
      {{ snackbar.text }}
      <template v-slot:actions>
        <v-btn variant="text" @click="snackbar.show = false">
          Close
        </v-btn>
      </template>
    </v-snackbar>
  </v-app>
</template>

<script lang="ts" setup>
import { ref, computed, provide } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useTheme } from 'vuetify'
import { useAuthStore } from '@/stores/auth'

const drawer = ref(true)
const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const theme = useTheme()

// Navigation items
const navItems = [
  { title: 'Dashboard', icon: 'mdi-view-dashboard-outline', to: '/' },
  { title: 'Messages', icon: 'mdi-message-text-outline', to: '/messages' },
  { title: 'Adapters', icon: 'mdi-connection', to: '/adapters' },
  { title: 'Instances', icon: 'mdi-server-outline', to: '/instances' },
  { title: 'Flows', icon: 'mdi-sitemap-outline', to: '/flows' },
  { title: 'Crons', icon: 'mdi-clock-outline', to: '/crons' },
  { title: 'Warnings', icon: 'mdi-alert-outline', to: '/warnings' },
  { title: 'System', icon: 'mdi-cog-outline', to: '/system' },
]

// Current page title
const currentPageTitle = computed(() => {
  const path = route.path
  const item = navItems.find(n => n.to === path)
  return item?.title || 'Pushikoo'
})

// Theme
const isDark = computed(() => theme.global.current.value.dark)

const toggleTheme = () => {
  theme.global.name.value = isDark.value ? 'light' : 'dark'
}

// Snackbar
const snackbar = ref({
  show: false,
  text: '',
  color: 'success',
  timeout: 3000
})

// Show snackbar function
const showSnackbar = (text: string, color = 'success') => {
  snackbar.value.text = text
  snackbar.value.color = color
  snackbar.value.show = true
}

// Provide snackbar to child components
provide('showSnackbar', showSnackbar)

// Logout
const handleLogout = () => {
  auth.logout()
  router.push('/login')
}
</script>

<style scoped>
.nav-drawer {
  border-right: 1px solid rgba(0, 0, 0, 0.12) !important;
  height: 100vh !important;
  position: fixed !important;
}

:root.v-theme--dark .nav-drawer {
  border-right: 1px solid rgba(255, 255, 255, 0.12) !important;
}

.nav-items {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s ease;
  color: rgba(var(--v-theme-on-surface), 0.7);
}

.nav-item:hover {
  background: rgba(var(--v-theme-on-surface), 0.04);
}

.nav-item--active {
  background: rgb(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.nav-item--active:hover {
  background: rgb(var(--v-theme-primary), 0.16);
}

.nav-item--danger:hover {
  background: rgba(var(--v-theme-error), 0.08);
  color: rgb(var(--v-theme-error));
}

.nav-item-text {
  font-size: 14px;
  font-weight: 500;
}
</style>
