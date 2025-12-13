<template>
  <v-container fluid>
    <!-- Page Header -->
    <v-row class="mb-6">
      <v-col cols="12">
        <div class="d-flex align-center justify-space-between flex-wrap ga-4">
          <div>
            <h1 class="text-h4 font-weight-bold mb-1">Scheduled Tasks</h1>
            <p class="text-body-2 text-medium-emphasis mb-0">
              Manage cron jobs for automated flow execution
            </p>
          </div>
          <div class="d-flex ga-2">
            <v-btn color="primary" variant="tonal" prepend-icon="mdi-refresh" @click="refreshData" :loading="loading">
              Refresh
            </v-btn>
            <v-btn color="primary" prepend-icon="mdi-plus" @click="openCreateDialog">
              Create Cron
            </v-btn>
          </div>
        </div>
      </v-col>
    </v-row>

    <!-- Crons Table -->
    <v-row>
      <v-col cols="12">
        <v-card>
          <v-card-text v-if="initialLoading" class="pa-0">
            <LoadingSpinner text="Loading cron jobs..." />
          </v-card-text>
          <v-data-table v-show="!initialLoading" :items="crons" :headers="headers" :loading="loading"
            class="elevation-0">
            <template v-slot:item.flow_id="{ item }">
              <div class="d-flex align-center">
                <v-avatar color="primary" variant="tonal" size="32" class="mr-3">
                  <v-icon icon="mdi-sitemap" size="16"></v-icon>
                </v-avatar>
                <span class="font-weight-medium">{{ getFlowDisplayName(item.flow_id) }}</span>
              </div>
            </template>

            <template v-slot:item.cron="{ item }">
              <v-chip color="info" variant="tonal" size="small" label>
                <v-icon icon="mdi-clock-outline" size="small" class="mr-1"></v-icon>
                {{ item.cron }}
              </v-chip>
            </template>

            <template v-slot:item.id="{ item }">
              <code class="text-caption">{{ item.id }}</code>
            </template>

            <template v-slot:item.actions="{ item }">
              <v-btn icon="mdi-delete-outline" variant="text" size="small" color="error"
                @click="confirmDeleteItem(item)" />
            </template>

            <template v-slot:no-data>
              <div class="text-center py-8">
                <v-icon icon="mdi-clock-outline" size="64" color="medium-emphasis" class="mb-4"></v-icon>
                <div class="text-h6 text-medium-emphasis">No Scheduled Tasks</div>
                <div class="text-body-2 text-medium-emphasis mb-4">
                  Create a cron job to automate flow execution
                </div>
                <v-btn color="primary" prepend-icon="mdi-plus" @click="openCreateDialog">
                  Create Cron
                </v-btn>
              </div>
            </template>
          </v-data-table>
        </v-card>
      </v-col>
    </v-row>

    <!-- Create Dialog -->
    <v-dialog v-model="dialog" max-width="500px">
      <v-card rounded="xl">
        <v-card-title class="d-flex align-center pa-4">
          <v-icon icon="mdi-plus-circle" class="mr-2"></v-icon>
          Create Scheduled Task
          <v-spacer></v-spacer>
          <v-btn icon="mdi-close" variant="text" size="small" @click="closeDialog"></v-btn>
        </v-card-title>
        <v-divider></v-divider>
        <v-card-text class="pa-4">
          <v-form ref="form" @submit.prevent="saveItem">
            <v-autocomplete v-model="newItem.flow_id" :items="availableFlows" item-title="displayName"
              item-value="id" label="Flow" prepend-inner-icon="mdi-sitemap" :rules="[v => !!v || 'Required']"
              class="mb-4">
              <template v-slot:item="{ props, item }">
                <v-list-item v-bind="props"></v-list-item>
              </template>
            </v-autocomplete>

            <v-text-field v-model="newItem.cron" label="Cron Expression" placeholder="*/30 * * * *"
              prepend-inner-icon="mdi-clock-outline" :rules="[v => !!v || 'Required']"
              hint="Standard cron format: minute hour day month weekday" persistent-hint></v-text-field>

            <v-alert type="info" variant="tonal" density="compact" class="mt-4">
              <div class="text-caption">
                <strong>Examples:</strong><br>
                • <code>*/5 * * * *</code> - Every 5 minutes<br>
                • <code>0 * * * *</code> - Every hour<br>
                • <code>0 0 * * *</code> - Daily at midnight
              </div>
            </v-alert>
          </v-form>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-actions class="pa-4">
          <v-spacer></v-spacer>
          <v-btn variant="text" @click="closeDialog">Cancel</v-btn>
          <v-btn color="primary" @click="saveItem" :loading="saving"
            :disabled="!newItem.flow_id || !newItem.cron">
            Create
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Delete Confirmation -->
    <v-dialog v-model="deleteDialog" max-width="400px">
      <v-card rounded="xl">
        <v-card-title class="d-flex align-center pa-4">
          <v-icon icon="mdi-alert-circle" color="error" class="mr-2"></v-icon>
          Delete Scheduled Task
        </v-card-title>
        <v-card-text>
          Are you sure you want to delete this cron job? This action cannot be undone.
        </v-card-text>
        <v-card-actions class="pa-4">
          <v-spacer></v-spacer>
          <v-btn variant="text" @click="deleteDialog = false">Cancel</v-btn>
          <v-btn color="error" variant="tonal" @click="deleteItem" :loading="deleting">
            Delete
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script lang="ts" setup>
import { ref, onMounted, onActivated, inject } from 'vue'
import { CronsService, FlowsService, AdaptersService, type Cron, type Flow } from '@/client'
import LoadingSpinner from '@/components/LoadingSpinner.vue'

const showSnackbar = inject<(text: string, color?: string) => void>('showSnackbar', () => { })

const crons = ref<Cron[]>([])
const loading = ref(false)
const initialLoading = ref(true)
const saving = ref(false)
const dialog = ref(false)
const deleteDialog = ref(false)
const newItem = ref<{ flow_id: string; cron: string }>({ flow_id: '', cron: '' })
const itemToDelete = ref<Cron | null>(null)
const deleting = ref(false)

const flowMap = ref<Record<string, string>>({})
const availableFlows = ref<{ id: string; displayName: string }[]>([])

const headers = [
  { title: 'Flow', key: 'flow_id' },
  { title: 'Schedule', key: 'cron', width: '200px' },
  { title: 'ID', key: 'id', width: '250px' },
  { title: 'Actions', key: 'actions', align: 'end' as const, sortable: false, width: '80px' },
]

onMounted(async () => {
  await loadMetadata()
  await loadData()
})

onActivated(async () => {
  await refreshData()
})

const loadMetadata = async () => {
  try {
    // Load all flows
    const flows: Flow[] = await FlowsService.listFlowsApiV1FlowsGet({})
    
    // Load all adapter instances to display node names
    const adapters = (await AdaptersService.listAdaptersApiV1AdaptersGet()) || []
    const instanceNameMap: Record<string, string> = {}
    
    for (const adapter of adapters) {
      const instances = await AdaptersService.listAdapterInstancesApiV1AdaptersAdapterNameInstancesGet({
        adapterName: adapter.name
      })
      for (const inst of instances) {
        instanceNameMap[inst.id] = `${adapter.name} / ${inst.identifier}`
      }
    }
    
    // Build flow display name mapping
    const map: Record<string, string> = {}
    const list: { id: string; displayName: string }[] = []
    
    for (const flow of flows) {
      const firstNodeId = flow.nodes[0]
      const firstNodeName = firstNodeId 
        ? (instanceNameMap[firstNodeId] || firstNodeId)
        : 'Empty Flow'
      const displayName = flow.nodes.length > 1 
        ? `${firstNodeName} → ... (${flow.nodes.length} nodes)`
        : firstNodeName
      
      map[flow.id] = displayName
      list.push({ id: flow.id, displayName })
    }
    
    flowMap.value = map
    availableFlows.value = list
  } catch (e) {
    console.error('Failed to load metadata', e)
  }
}

const loadData = async () => {
  loading.value = true
  try {
    crons.value = await CronsService.listCronsApiV1CronsGet({})
  } catch (e) {
    console.error(e)
    showSnackbar('Failed to load crons', 'error')
  } finally {
    loading.value = false
    initialLoading.value = false
  }
}

const refreshData = async () => {
  await loadMetadata()
  await loadData()
}

const getFlowDisplayName = (id: string) => {
  return flowMap.value[id] || id
}

const openCreateDialog = () => {
  newItem.value = { flow_id: '', cron: '' }
  dialog.value = true
}

const closeDialog = () => {
  dialog.value = false
}

const saveItem = async () => {
  if (!newItem.value.flow_id || !newItem.value.cron) return

  saving.value = true
  try {
    await CronsService.createCronApiV1CronsPost({
      requestBody: newItem.value
    })
    dialog.value = false
    await loadData()
  } catch (e) {
    console.error(e)
    showSnackbar('Failed to create cron', 'error')
  } finally {
    saving.value = false
  }
}

const confirmDeleteItem = (item: Cron) => {
  itemToDelete.value = item
  deleteDialog.value = true
}

const deleteItem = async () => {
  if (!itemToDelete.value) return
  deleting.value = true
  try {
    await CronsService.deleteCronApiV1CronsCronIdDelete({ cronId: itemToDelete.value.id })
    deleteDialog.value = false
    itemToDelete.value = null
    await loadData()
  } catch (e) {
    console.error(e)
    showSnackbar('Failed to delete cron', 'error')
  } finally {
    deleting.value = false
  }
}
</script>
