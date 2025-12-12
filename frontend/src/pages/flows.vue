<template>
  <v-container fluid>
    <!-- Page Header -->
    <v-row class="mb-6">
      <v-col cols="12">
        <div class="d-flex align-center justify-space-between flex-wrap ga-4">
          <div>
            <h1 class="text-h4 font-weight-bold mb-1">Flows</h1>
            <p class="text-body-2 text-medium-emphasis mb-0">
              Create and manage data processing pipelines
            </p>
          </div>
          <div class="d-flex ga-2">
            <v-btn color="primary" variant="tonal" prepend-icon="mdi-refresh" @click="refreshData" :loading="loading">
              Refresh
            </v-btn>
            <v-btn color="primary" prepend-icon="mdi-plus" @click="openCreateDialog">
              Create Flow
            </v-btn>
          </div>
        </div>
      </v-col>
    </v-row>

    <!-- Flows Table -->
    <v-row>
      <v-col cols="12">
        <v-card>
          <v-card-text v-if="initialLoading" class="pa-0">
            <LoadingSpinner text="Loading flows..." />
          </v-card-text>
          <v-data-table v-show="!initialLoading" :items="flows" :headers="headers" :loading="loading"
            class="elevation-0">
            <template v-slot:item.id="{ item }">
              <code class="text-caption">{{ item.id }}</code>
            </template>

            <template v-slot:item.nodes="{ item }">
              <div class="d-flex flex-wrap ga-1">
                <template v-for="(nodeId, index) in item.nodes" :key="nodeId">
                  <v-chip size="small" color="primary" variant="tonal" label>
                    {{ getInstanceName(nodeId) }}
                  </v-chip>
                  <v-icon v-if="index < item.nodes.length - 1" icon="mdi-arrow-right" size="small"
                    class="mx-1 text-medium-emphasis"></v-icon>
                </template>
                <span v-if="item.nodes.length === 0" class="text-medium-emphasis text-caption">
                  No nodes
                </span>
              </div>
            </template>

            <template v-slot:item.actions="{ item }">
              <v-btn icon="mdi-pencil-outline" variant="text" size="small" color="primary" @click="editFlow(item)" />
              <v-btn icon="mdi-delete-outline" variant="text" size="small" color="error"
                @click="confirmDeleteFlow(item)" />
            </template>

            <template v-slot:no-data>
              <div class="text-center py-8">
                <v-icon icon="mdi-sitemap-outline" size="64" color="medium-emphasis" class="mb-4"></v-icon>
                <div class="text-h6 text-medium-emphasis">No Flows</div>
                <div class="text-body-2 text-medium-emphasis mb-4">
                  Create your first flow to automate data processing
                </div>
                <v-btn color="primary" prepend-icon="mdi-plus" @click="openCreateDialog">
                  Create Flow
                </v-btn>
              </div>
            </template>
          </v-data-table>
        </v-card>
      </v-col>
    </v-row>

    <!-- Create/Edit Dialog -->
    <v-dialog v-model="dialog" max-width="700px" persistent>
      <v-card rounded="xl">
        <v-card-title class="d-flex align-center pa-4">
          <v-icon :icon="isEditing ? 'mdi-pencil' : 'mdi-plus-circle'" class="mr-2"></v-icon>
          {{ isEditing ? 'Edit Flow' : 'Create Flow' }}
          <v-spacer></v-spacer>
          <v-btn icon="mdi-close" variant="text" size="small" @click="closeDialog"></v-btn>
        </v-card-title>
        <v-divider></v-divider>
        <v-card-text class="pa-4">
          <div class="d-flex align-center mb-4">
            <v-icon icon="mdi-sitemap" class="mr-2"></v-icon>
            <span class="text-subtitle-1 font-weight-bold">Pipeline Nodes</span>
            <v-spacer></v-spacer>
            <v-chip size="small" color="info" variant="tonal">
              {{ editedItem.nodes?.length || 0 }} nodes
            </v-chip>
          </div>

          <v-card variant="flat" class="mb-4 flow-nodes-card" rounded="lg">
            <v-list v-if="editedItem.nodes && editedItem.nodes.length > 0" density="compact" class="bg-transparent">
              <draggable v-model="editedItem.nodes" handle=".handle" item-key="element">
                <template #item="{ element, index }">
                  <v-list-item>
                    <template v-slot:prepend>
                      <v-icon class="handle cursor-move mr-2" icon="mdi-drag-vertical"></v-icon>
                      <v-avatar color="primary" variant="tonal" size="32" class="mr-3">
                        {{ index + 1 }}
                      </v-avatar>
                    </template>
                    <v-list-item-title class="font-weight-medium">
                      {{ getInstanceName(element) }}
                    </v-list-item-title>
                    <template v-slot:append>
                      <v-btn icon="mdi-close" variant="text" size="small" color="error" @click="removeNode(index)" />
                    </template>
                  </v-list-item>
                </template>
              </draggable>
            </v-list>
            <div v-else class="text-center text-medium-emphasis py-6">
              <v-icon icon="mdi-package-variant" size="32" class="mb-2"></v-icon>
              <div>No nodes added yet</div>
              <div class="text-caption">Add adapter instances to build your pipeline</div>
            </div>
          </v-card>

          <v-autocomplete v-model="nodeToAdd" :items="availableInstances" item-title="displayName" item-value="id"
            label="Add Node" prepend-inner-icon="mdi-plus" return-object placeholder="Select an adapter instance"
            hide-details clearable>
            <template v-slot:append>
              <v-btn color="primary" variant="tonal" @click="addNode" :disabled="!nodeToAdd">
                Add
              </v-btn>
            </template>
          </v-autocomplete>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-actions class="pa-4">
          <v-spacer></v-spacer>
          <v-btn variant="text" @click="closeDialog">Cancel</v-btn>
          <v-btn color="primary" @click="saveFlow" :loading="saving">
            {{ isEditing ? 'Save Changes' : 'Create Flow' }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Delete Confirmation -->
    <v-dialog v-model="deleteDialog" max-width="400px">
      <v-card rounded="xl">
        <v-card-title class="d-flex align-center pa-4">
          <v-icon icon="mdi-alert-circle" color="error" class="mr-2"></v-icon>
          Delete Flow
        </v-card-title>
        <v-card-text>
          Are you sure you want to delete this flow? This action cannot be undone.
        </v-card-text>
        <v-card-actions class="pa-4">
          <v-spacer></v-spacer>
          <v-btn variant="text" @click="deleteDialog = false">Cancel</v-btn>
          <v-btn color="error" variant="tonal" @click="deleteFlow" :loading="deleting">
            Delete
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script lang="ts" setup>
import { ref, onMounted, onActivated, inject } from 'vue'
import { FlowsService, AdaptersService, type Flow } from '@/client'
import draggable from 'vuedraggable'
import LoadingSpinner from '@/components/LoadingSpinner.vue'

const showSnackbar = inject<(text: string, color?: string) => void>('showSnackbar', () => { })

const flows = ref<Flow[]>([])
const loading = ref(false)
const initialLoading = ref(true)
const saving = ref(false)
const dialog = ref(false)
const deleteDialog = ref(false)
const isEditing = ref(false)
const editedItem = ref<{ id?: string; nodes: string[] }>({ nodes: [] })
const nodeToAdd = ref<{ id: string; displayName: string } | null>(null)
const itemToDelete = ref<Flow | null>(null)
const deleting = ref(false)

const instanceMap = ref<Record<string, string>>({})
const availableInstances = ref<{ id: string; displayName: string }[]>([])

const headers = [
  { title: 'ID', key: 'id', width: '250px' },
  { title: 'Pipeline', key: 'nodes' },
  { title: 'Actions', key: 'actions', align: 'end' as const, sortable: false, width: '120px' },
]

onMounted(async () => {
  await Promise.all([loadMetadata(), loadFlows()])
})

onActivated(async () => {
  await refreshData()
})

const loadMetadata = async () => {
  try {
    const adapters = (await AdaptersService.listAdaptersApiV1AdaptersGet()) || []
    const instancePromises = adapters.map(adapter =>
      AdaptersService.listAdapterInstancesApiV1AdaptersAdapterNameInstancesGet({
        adapterName: adapter.name
      }).then(instances =>
        instances ? instances.map(i => ({ ...i, adapterName: adapter.name })) : []
      )
    )

    const results = await Promise.all(instancePromises)
    const allInstances = results.flat()

    const map: Record<string, string> = {}
    const list: { id: string; displayName: string }[] = []

    for (const inst of allInstances) {
      const name = `${inst.adapterName} / ${inst.identifier}`
      map[inst.id] = name
      list.push({ id: inst.id, displayName: name })
    }
    instanceMap.value = map
    availableInstances.value = list
  } catch (e) {
    console.error('Failed to load metadata', e)
  }
}

const loadFlows = async () => {
  loading.value = true
  try {
    flows.value = (await FlowsService.listFlowsApiV1FlowsGet({})) || []
  } catch (e) {
    console.error(e)
    showSnackbar('Failed to load flows', 'error')
  } finally {
    loading.value = false
    initialLoading.value = false
  }
}

const refreshData = async () => {
  await Promise.all([loadMetadata(), loadFlows()])
}

const getInstanceName = (id: string) => {
  return instanceMap.value[id] || id
}

const openCreateDialog = () => {
  isEditing.value = false
  editedItem.value = { nodes: [] }
  nodeToAdd.value = null
  dialog.value = true
}

const editFlow = (item: Flow) => {
  isEditing.value = true
  editedItem.value = { ...item, nodes: [...item.nodes] }
  nodeToAdd.value = null
  dialog.value = true
}

const addNode = () => {
  if (nodeToAdd.value) {
    editedItem.value.nodes.push(nodeToAdd.value.id)
    nodeToAdd.value = null
  }
}

const removeNode = (index: number) => {
  editedItem.value.nodes.splice(index, 1)
}

const closeDialog = () => {
  dialog.value = false
}

const saveFlow = async () => {
  saving.value = true
  try {
    if (isEditing.value && editedItem.value.id) {
      await FlowsService.updateFlowApiV1FlowsFlowIdPut({
        flowId: editedItem.value.id,
        requestBody: { nodes: editedItem.value.nodes }
      })
    } else {
      await FlowsService.createFlowApiV1FlowsPost({
        requestBody: { nodes: editedItem.value.nodes }
      })
    }
    dialog.value = false
    await loadFlows()
  } catch (e) {
    console.error(e)
    showSnackbar('Failed to save flow', 'error')
  } finally {
    saving.value = false
  }
}

const confirmDeleteFlow = (item: Flow) => {
  itemToDelete.value = item
  deleteDialog.value = true
}

const deleteFlow = async () => {
  if (!itemToDelete.value) return
  deleting.value = true
  try {
    await FlowsService.deleteFlowApiV1FlowsFlowIdDelete({ flowId: itemToDelete.value.id })
    deleteDialog.value = false
    itemToDelete.value = null
    await loadFlows()
  } catch (e) {
    console.error(e)
    showSnackbar('Failed to delete flow', 'error')
  } finally {
    deleting.value = false
  }
}
</script>

<style scoped>
.cursor-move {
  cursor: move;
}

.flow-nodes-card {
  border: 1px solid rgba(0, 0, 0, 0.12);
}

:root.v-theme--dark .flow-nodes-card {
  border-color: rgba(255, 255, 255, 0.12);
}
</style>
