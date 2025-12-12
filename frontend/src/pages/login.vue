<route lang="yaml">
meta:
  layout: blank
</route>

<template>
  <v-app class="login-bg">
    <v-container class="fill-height" fluid>
      <v-row justify="center" align="center">
        <v-col cols="12" sm="8" md="5" lg="4" xl="3">
          <!-- Logo/Brand Section -->
          <div class="text-center mb-8">
            <v-avatar color="primary" size="80" class="mb-4 elevation-4">
              <v-icon icon="mdi-rocket-launch" size="48"></v-icon>
            </v-avatar>
            <h1 class="text-h4 font-weight-bold mb-2">Pushikoo</h1>
            <p class="text-body-2 text-medium-emphasis">
              Sign in to access your dashboard
            </p>
          </div>

          <!-- Login Card -->
          <v-card class="pa-2" rounded="xl" elevation="8">
            <v-card-text class="pa-6">
              <v-form @submit.prevent="handleSubmit">
                <v-text-field v-model="token" label="Access Token" prepend-inner-icon="mdi-key-variant"
                  :type="showToken ? 'text' : 'password'" :append-inner-icon="showToken ? 'mdi-eye-off' : 'mdi-eye'"
                  @click:append-inner="showToken = !showToken" autocomplete="off" class="mb-4" hide-details="auto" />

                <v-expand-transition>
                  <v-alert v-if="errorMessage" type="error" variant="tonal" density="compact" class="mb-4" closable
                    @click:close="errorMessage = null">
                    {{ errorMessage }}
                  </v-alert>
                </v-expand-transition>

                <v-btn block color="primary" size="large" type="submit" :loading="loading" :disabled="!token || loading"
                  class="mb-4" rounded="lg">
                  <v-icon icon="mdi-login" class="mr-2"></v-icon>
                  Sign In with Token
                </v-btn>
              </v-form>

              <div class="d-flex align-center my-4">
                <v-divider></v-divider>
                <span class="text-caption text-medium-emphasis px-4">OR</span>
                <v-divider></v-divider>
              </div>

              <v-btn block variant="outlined" color="secondary" size="large" @click="handleSsoLogin" rounded="lg">
                <v-icon icon="mdi-account-key" class="mr-2"></v-icon>
                Sign In with SSO
              </v-btn>
            </v-card-text>
          </v-card>

          <!-- Footer -->
          <div class="text-center mt-6">
            <p class="text-caption text-medium-emphasis">
              Secure authentication powered by Pushikoo
            </p>
          </div>
        </v-col>
      </v-row>
    </v-container>
  </v-app>
</template>

<script lang="ts" setup>
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const route = useRoute()

const auth = useAuthStore()

const token = ref('')
const loading = ref(false)
const errorMessage = ref<string | null>(null)
const showToken = ref(false)

onMounted(async () => {
  auth.initializeFromStorage()

  const queryToken = route.query.token
  if (typeof queryToken === 'string' && queryToken) {
    await handleTokenLogin(queryToken)

    const { token: _token, ...rest } = route.query
    router.replace({ path: route.path, query: rest })
  }
})

const handleTokenLogin = async (rawToken?: string) => {
  if (loading.value) return

  const value = (rawToken ?? token.value).trim()
  if (!value) return

  loading.value = true
  errorMessage.value = null

  try {
    await auth.loginWithToken(value)
    await router.isReady()
    await router.replace('/')
  } catch (err) {
    auth.logout()
    errorMessage.value = 'Invalid token. Please check and try again.'
  } finally {
    loading.value = false
  }
}

const handleSubmit = () => {
  handleTokenLogin()
}

const handleSsoLogin = () => {
  const apiBase = import.meta.env.VITE_API_BASE_URL ?? ''
  const ssoPath = '/api/v1/oauth/login'
  const url = apiBase ? `${apiBase}${ssoPath}` : ssoPath

  window.location.href = url
}
</script>

<style scoped>
.login-bg {
  background: linear-gradient(135deg, rgb(var(--v-theme-primary), 0.1) 0%, rgb(var(--v-theme-secondary), 0.1) 100%);
}
</style>
