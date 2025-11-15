<template>
  <v-container class="fill-height d-flex align-center justify-center px-4" fluid>
    <v-row class="w-100" justify="center">
      <v-col cols="12" sm="8" md="6" lg="4">
        <v-card elevation="2" rounded="lg">
          <v-card-text class="pt-6 pa-9 text-center">
            <div class="text-h5 font-weight-medium mb-2">
              Pushikoo
            </div>

            <div class="text-body-2 text-medium-emphasis mb-4">
              Home content is not implemented yet.
            </div>

            <div class="text-body-2">
              Current token:
              <span v-if="auth.token" class="font-mono">
                {{ auth.token }}
              </span>
              <span v-else class="text-disabled">
                None
              </span>
            </div>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>

<script lang="ts" setup>
import { useAuthStore } from '@/stores/auth'
import { SystemService } from '@/client'

const router = useRouter()
const auth = useAuthStore()

onMounted(async () => {
  auth.initializeFromStorage()

  if (!auth.token) {
    console.debug('return to login')
    router.replace('/login')
    return
  }

  try {

    await SystemService.getSystemConfigApiV1SystemConfigGet()
  } catch (error) {
    auth.logout()
    router.replace('/login')
  }
})
</script>
