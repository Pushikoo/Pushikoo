<template>
  <v-container class="fill-height d-flex align-center justify-center px-4" fluid>
    <v-row class="w-100" justify="center">
      <v-col cols="12" sm="8" md="5" lg="4" xl="3">
        <v-card elevation="2" rounded="lg">
          <v-card-text class="pt-6 pa-9">
            <div class="text-h5 font-weight-medium mb-1">
              Login to Pushikoo
            </div>

            <div class="text-body-2 text-medium-emphasis mb-6">
              Use your access token to sign in.
            </div>

            <v-form @submit.prevent="handleSubmit">
              <v-text-field v-model="token" label="Access token" variant="outlined" density="comfortable"
                prepend-inner-icon="mdi-key" autocomplete="off" :type="showToken ? 'text' : 'password'"
                :append-inner-icon="showToken ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                @click:append-inner="showToken = !showToken" class="" />

              <v-alert v-if="errorMessage" type="error" density="compact" variant="tonal" class="mb-4">
                {{ errorMessage }}
              </v-alert>

              <v-btn block color="primary" size="large" type="submit" :loading="loading" :disabled="!token || loading"
                class="mb-3" prepend-icon="mdi-key-variant">
                Sign in with token
              </v-btn>
            </v-form>

            <v-divider class="my-4">
              <span class="text-caption text-medium-emphasis px-3">or</span>
            </v-divider>

            <v-btn block variant="outlined" color="primary" size="large" @click="handleSsoLogin"
              prepend-icon="mdi-account-arrow-right">
              Sign in with SSO
            </v-btn>

            <!--
            <div class="text-caption text-medium-emphasis mt-4">
              By continuing, you agree to the usage policy.
            </div>
            -->
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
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
    debugger
    await auth.loginWithToken(value)
    // After successful login redirect to the home page
    await router.isReady()
    await router.replace('/')

  } catch (err) {
    auth.logout()
    errorMessage.value = 'Invalid token, login failed. Please try again.'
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
