<template>
  <v-container fluid>
    <!-- Page Header -->
    <v-row class="mb-6">
      <v-col cols="12">
        <div class="d-flex align-center justify-space-between flex-wrap ga-4">
          <div>
            <h1 class="text-h4 font-weight-bold mb-1">Dashboard</h1>
            <p class="text-body-2 text-medium-emphasis mb-0">
              Welcome to Pushikoo Dashboard. Manage your adapters and message flows.
            </p>
          </div>
        </div>
      </v-col>
    </v-row>

    <!-- Quick Stats Cards -->
    <v-row class="mb-6">
      <v-col cols="12" sm="6" md="3">
        <v-card class="h-100" color="primary" variant="tonal">
          <v-card-text class="d-flex flex-column">
            <div class="d-flex align-center justify-space-between mb-2">
              <v-icon icon="mdi-message-text-outline" size="32"></v-icon>
              <v-chip size="small" color="primary" variant="elevated">Live</v-chip>
            </div>
            <div class="text-h4 font-weight-bold mb-1">Messages</div>
            <div class="text-body-2 text-medium-emphasis">View and manage messages</div>
          </v-card-text>
          <v-card-actions>
            <v-btn variant="text" color="primary" to="/messages" append-icon="mdi-arrow-right">
              View All
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>

      <v-col cols="12" sm="6" md="3">
        <v-card class="h-100" color="secondary" variant="tonal">
          <v-card-text class="d-flex flex-column">
            <div class="d-flex align-center justify-space-between mb-2">
              <v-icon icon="mdi-connection" size="32"></v-icon>
              <v-chip size="small" color="secondary" variant="elevated">Active</v-chip>
            </div>
            <div class="text-h4 font-weight-bold mb-1">Adapters</div>
            <div class="text-body-2 text-medium-emphasis">Configure adapters & packages</div>
          </v-card-text>
          <v-card-actions>
            <v-btn variant="text" color="secondary" to="/adapters" append-icon="mdi-arrow-right">
              Manage
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>

      <v-col cols="12" sm="6" md="3">
        <v-card class="h-100" color="info" variant="tonal">
          <v-card-text class="d-flex flex-column">
            <div class="d-flex align-center justify-space-between mb-2">
              <v-icon icon="mdi-server-outline" size="32"></v-icon>
            </div>
            <div class="text-h4 font-weight-bold mb-1">Instances</div>
            <div class="text-body-2 text-medium-emphasis">Manage adapter instances</div>
          </v-card-text>
          <v-card-actions>
            <v-btn variant="text" color="info" to="/instances" append-icon="mdi-arrow-right">
              Configure
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>

      <v-col cols="12" sm="6" md="3">
        <v-card class="h-100" color="warning" variant="tonal">
          <v-card-text class="d-flex flex-column">
            <div class="d-flex align-center justify-space-between mb-2">
              <v-icon icon="mdi-sitemap-outline" size="32"></v-icon>
            </div>
            <div class="text-h4 font-weight-bold mb-1">Flows</div>
            <div class="text-body-2 text-medium-emphasis">Automate data pipelines</div>
          </v-card-text>
          <v-card-actions>
            <v-btn variant="text" color="warning" to="/flows" append-icon="mdi-arrow-right">
              Setup
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>
    </v-row>

    <!-- Navigation Cards Grid -->
    <v-row class="mb-6">
      <v-col cols="12">
        <h2 class="text-h6 font-weight-bold mb-4">Quick Navigation</h2>
      </v-col>
      <v-col cols="12" sm="6" md="4" v-for="item in navigationItems" :key="item.title">
        <v-card :to="item.to" hover class="h-100 transition-swing">
          <v-card-text class="d-flex align-center">
            <v-avatar :color="item.color" variant="tonal" size="48" class="mr-4">
              <v-icon :icon="item.icon" size="24"></v-icon>
            </v-avatar>
            <div class="flex-grow-1">
              <div class="text-subtitle-1 font-weight-bold">{{ item.title }}</div>
              <div class="text-body-2 text-medium-emphasis">{{ item.subtitle }}</div>
            </div>
            <v-icon icon="mdi-chevron-right" color="medium-emphasis"></v-icon>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>

    <!-- System Status Card -->
    <v-row>
      <v-col cols="12" md="6">
        <v-card>
          <v-card-title class="d-flex align-center">
            <v-icon icon="mdi-server" class="mr-2"></v-icon>
            System Status
          </v-card-title>
          <v-divider></v-divider>
          <v-card-text v-if="loading">
            <LoadingSpinner text="Loading system status..." size="40" />
          </v-card-text>
          <v-card-text v-else-if="error">
            <v-alert type="error" variant="tonal" density="compact">
              {{ error }}
            </v-alert>
          </v-card-text>
          <v-card-text v-else-if="systemConfig">
            <v-list density="compact" class="bg-transparent">
              <v-list-item>
                <template v-slot:prepend>
                  <v-avatar :color="systemConfig.policy?.refresh_when_start ? 'success' : 'grey'" variant="tonal"
                    size="36">
                    <v-icon icon="mdi-refresh" size="20"></v-icon>
                  </v-avatar>
                </template>
                <v-list-item-title>Refresh on Start</v-list-item-title>
                <v-list-item-subtitle>
                  {{ systemConfig.policy?.refresh_when_start ? 'Enabled' : 'Disabled' }}
                </v-list-item-subtitle>
              </v-list-item>
              <v-list-item>
                <template v-slot:prepend>
                  <v-avatar color="info" variant="tonal" size="36">
                    <v-icon icon="mdi-clock-time-four-outline" size="20"></v-icon>
                  </v-avatar>
                </template>
                <v-list-item-title>Article Max Age</v-list-item-title>
                <v-list-item-subtitle>{{ systemConfig.policy?.article_max_ageday }} days</v-list-item-subtitle>
              </v-list-item>
            </v-list>
          </v-card-text>
          <v-card-actions v-if="systemConfig">
            <v-spacer></v-spacer>
            <v-btn variant="text" color="primary" to="/system" append-icon="mdi-cog">
              Configure
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>

      <v-col cols="12" md="6">
        <v-card class="h-100">
          <v-card-title class="d-flex align-center">
            <v-icon icon="mdi-lightning-bolt" class="mr-2"></v-icon>
            Quick Actions
          </v-card-title>
          <v-divider></v-divider>
          <v-card-text>
            <v-list density="compact" class="bg-transparent">
              <v-list-item to="/instances" prepend-icon="mdi-plus-circle-outline">
                <v-list-item-title>Create New Instance</v-list-item-title>
                <v-list-item-subtitle>Add a new adapter instance</v-list-item-subtitle>
              </v-list-item>
              <v-list-item to="/flows" prepend-icon="mdi-sitemap-outline">
                <v-list-item-title>Create New Flow</v-list-item-title>
                <v-list-item-subtitle>Set up a new data pipeline</v-list-item-subtitle>
              </v-list-item>
              <v-list-item to="/crons" prepend-icon="mdi-clock-outline">
                <v-list-item-title>Schedule Task</v-list-item-title>
                <v-list-item-subtitle>Create a new cron job</v-list-item-subtitle>
              </v-list-item>
            </v-list>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>

<script lang="ts" setup>
import { ref, onMounted, onActivated } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { SystemService, type SystemConfig } from '@/client'
import LoadingSpinner from '@/components/LoadingSpinner.vue'

const router = useRouter()
const auth = useAuthStore()

const loading = ref(false)
const error = ref<string | null>(null)
const systemConfig = ref<SystemConfig | null>(null)

const navigationItems = [
  { title: 'Crons', subtitle: 'Schedule recurring tasks', icon: 'mdi-clock-outline', to: '/crons', color: 'tertiary' },
  { title: 'Warnings', subtitle: 'Configure alert recipients', icon: 'mdi-alert-outline', to: '/warnings', color: 'error' },
  { title: 'System', subtitle: 'Global system settings', icon: 'mdi-cog-outline', to: '/system', color: 'primary' },
]

onMounted(async () => {
  auth.initializeFromStorage()

  if (!auth.token) {
    router.replace('/login')
    return
  }

  loading.value = true
  try {
    const response = await SystemService.getSystemConfigApiV1SystemConfigGet()
    systemConfig.value = response
  } catch (err) {
    console.error(err)
    error.value = 'Failed to load system configuration. Check your connection.'
    if ((err as any)?.status === 401) {
      auth.logout()
      router.replace('/login')
    }
  } finally {
    loading.value = false
  }
})

onActivated(async () => {
  loading.value = true
  error.value = null
  try {
    const response = await SystemService.getSystemConfigApiV1SystemConfigGet()
    systemConfig.value = response
  } catch (err) {
    console.error(err)
    error.value = 'Failed to load system configuration. Check your connection.'
    if ((err as any)?.status === 401) {
      auth.logout()
      router.replace('/login')
    }
  } finally {
    loading.value = false
  }
})
</script>
