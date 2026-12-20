<template>
    <v-container fluid>
        <!-- Page Header -->
        <v-row class="mb-6">
            <v-col cols="12">
                <h1 class="text-h5 text-sm-h4 font-weight-bold mb-1">{{ $t('adapters.title') }}</h1>
                <p class="text-body-2 text-medium-emphasis mb-0">
                    {{ $t('adapters.description') }}
                </p>
            </v-col>
        </v-row>

        <!-- Tabs Card -->
        <v-card class="card-outlined">
            <v-tabs v-model="tab" color="primary" align-tabs="start">
                <v-tab value="adapters" prepend-icon="mdi-puzzle">{{ $t('adapters.adaptersTab') }}</v-tab>
                <v-tab value="pip" prepend-icon="mdi-package-variant">{{ $t('adapters.pipPackagesTab') }}</v-tab>
            </v-tabs>

            <v-divider></v-divider>

            <v-window v-model="tab">
                <!-- Adapters Tab -->
                <v-window-item value="adapters">
                    <v-card-text>
                        <LoadingSpinner v-if="loadingAdapters" :text="$t('adapters.loadingAdapters')" />

                        <v-list v-else-if="adapters.length > 0" lines="two" class="bg-transparent">
                            <v-list-item v-for="adapter in adapters" :key="adapter.name" rounded="lg" class="mb-2"
                                border>
                                <template v-slot:prepend>
                                    <v-avatar :color="getAdapterTypeColor(adapter.type)" variant="tonal" size="48"
                                        class="d-none d-sm-flex">
                                        <v-icon :icon="getAdapterTypeIcon(adapter.type)"></v-icon>
                                    </v-avatar>
                                    <v-avatar :color="getAdapterTypeColor(adapter.type)" variant="tonal" size="36"
                                        class="d-flex d-sm-none">
                                        <v-icon :icon="getAdapterTypeIcon(adapter.type)" size="18"></v-icon>
                                    </v-avatar>
                                </template>
                                <v-list-item-title class="font-weight-bold">{{ adapter.name }}</v-list-item-title>
                                <v-list-item-subtitle class="d-flex flex-wrap align-center ga-1 mt-1">
                                    <v-chip size="x-small" :color="getAdapterTypeColor(adapter.type)" variant="tonal">
                                        {{ adapter.type }}
                                    </v-chip>
                                    <v-chip size="x-small" color="grey" variant="tonal">
                                        v{{ adapter.version }}
                                    </v-chip>
                                    <span class="text-caption text-medium-emphasis d-none d-sm-inline ml-1">{{
                                        adapter.summary || adapter.description ||
                                        '' }}</span>
                                </v-list-item-subtitle>
                                <template v-slot:append>
                                    <v-btn variant="tonal" color="primary" size="small" @click="openConfig(adapter)"
                                        class="d-none d-sm-flex">
                                        {{ $t('common.configure') }}
                                    </v-btn>
                                    <v-btn icon="mdi-cog" variant="tonal" color="primary" size="small"
                                        @click="openConfig(adapter)" class="d-flex d-sm-none">
                                    </v-btn>
                                </template>
                            </v-list-item>
                        </v-list>

                        <v-empty-state v-else icon="mdi-puzzle-outline" :title="$t('adapters.noAdapters')"
                            :text="$t('adapters.noAdaptersText')"></v-empty-state>
                    </v-card-text>
                </v-window-item>

                <!-- Pip Tab -->
                <v-window-item value="pip">
                    <v-card-text>
                        <v-row>
                            <!-- Index URLs -->
                            <v-col cols="12" lg="6">
                                <v-card variant="flat" class="h-100 pip-section-card">
                                    <v-card-title class="d-flex align-center">
                                        <v-icon icon="mdi-link-variant" class="mr-2"></v-icon>
                                        {{ $t('adapters.indexes') }}
                                    </v-card-title>
                                    <v-divider></v-divider>
                                    <v-card-text>
                                        <v-list v-if="indexes.length > 0" density="compact"
                                            class="bg-transparent">
                                            <v-list-item v-for="url in indexes" :key="url" rounded="lg"
                                                class="mb-1" border>
                                                <v-list-item-title class="text-body-2 text-truncate">{{ url
                                                    }}</v-list-item-title>
                                                <template v-slot:append>
                                                    <v-btn icon="mdi-delete-outline" variant="text" size="small"
                                                        color="error" @click="removeIndex(url)"></v-btn>
                                                </template>
                                            </v-list-item>
                                        </v-list>
                                        <div v-else class="text-center text-medium-emphasis py-4">
                                            {{ $t('adapters.noIndexesConfigured') }}
                                        </div>
                                        <v-divider class="my-4"></v-divider>
                                        <div class="d-flex align-center ga-2">
                                            <v-text-field v-model="newIndexUrl"
                                                :placeholder="$t('adapters.placeholderPyPiUrl')" hide-details
                                                density="compact"></v-text-field>
                                            <v-btn color="primary" @click="addIndex" :loading="addingUrl"
                                                :disabled="!newIndexUrl">
                                                {{ $t('common.add') }}
                                            </v-btn>
                                        </div>
                                    </v-card-text>
                                </v-card>
                            </v-col>

                            <!-- Package Management -->
                            <v-col cols="12" lg="6">
                                <v-card variant="flat" class="h-100 pip-section-card">
                                    <v-card-title class="d-flex align-center">
                                        <v-icon icon="mdi-package-variant-closed" class="mr-2"></v-icon>
                                        {{ $t('adapters.packageManagement') }}
                                    </v-card-title>
                                    <v-divider></v-divider>
                                    <v-card-text>
                                        <v-tabs v-model="pipActionTab" density="compact" color="primary" class="mb-4">
                                            <v-tab value="install" size="small">{{ $t('adapters.install') }}</v-tab>
                                            <v-tab value="upload" size="small">{{ $t('adapters.upload') }}</v-tab>
                                            <v-tab value="uninstall" size="small">{{ $t('adapters.uninstall') }}</v-tab>
                                        </v-tabs>

                                        <v-window v-model="pipActionTab">
                                            <!-- Install -->
                                            <v-window-item value="install">
                                                <v-form @submit.prevent="installPackage">
                                                    <v-text-field v-model="installSpec"
                                                        :label="$t('adapters.packageSpecification')"
                                                        :placeholder="$t('adapters.placeholderPackageName')"
                                                        prepend-inner-icon="mdi-package-variant"
                                                        class="mb-3"></v-text-field>
                                                    
                                                    <!-- Index URL Selection -->
                                                    <v-select v-model="selectedIndexUrl"
                                                        :label="$t('adapters.indexUrl')"
                                                        :items="indexUrlOptions"
                                                        item-title="title"
                                                        item-value="value"
                                                        density="compact"
                                                        class="mb-3"
                                                        clearable
                                                        hide-details></v-select>
                                                    
                                                    <!-- Extra Index URLs Selection -->
                                                    <v-select v-model="selectedExtraIndexUrls"
                                                        :label="$t('adapters.extraIndexUrls')"
                                                        :items="indexes"
                                                        density="compact"
                                                        class="mb-3"
                                                        multiple
                                                        chips
                                                        closable-chips
                                                        hide-details></v-select>
                                                    
                                                    <div class="d-flex ga-4 mb-4">
                                                        <v-checkbox v-model="force" :label="$t('adapters.force')"
                                                            hide-details density="compact"></v-checkbox>
                                                        <v-checkbox v-model="upgrade" :label="$t('adapters.upgrade')"
                                                            hide-details density="compact"></v-checkbox>
                                                    </div>
                                                    <v-btn block color="success" type="submit" :loading="processing"
                                                        :disabled="!installSpec">
                                                        <v-icon icon="mdi-download" class="mr-2"></v-icon>
                                                        {{ $t('adapters.installPackage') }}
                                                    </v-btn>
                                                </v-form>
                                            </v-window-item>

                                            <!-- Upload -->
                                            <v-window-item value="upload">
                                                <v-file-input v-model="uploadFile" :label="$t('adapters.selectWhlFile')"
                                                    accept=".whl" prepend-icon="" prepend-inner-icon="mdi-file-upload"
                                                    show-size class="mb-3"></v-file-input>
                                                
                                                <!-- Index URL Selection for Upload -->
                                                <v-select v-model="selectedIndexUrl"
                                                    :label="$t('adapters.indexUrl')"
                                                    :items="indexUrlOptions"
                                                    item-title="title"
                                                    item-value="value"
                                                    density="compact"
                                                    class="mb-3"
                                                    clearable
                                                    hide-details></v-select>
                                                
                                                <!-- Extra Index URLs Selection for Upload -->
                                                <v-select v-model="selectedExtraIndexUrls"
                                                    :label="$t('adapters.extraIndexUrls')"
                                                    :items="indexes"
                                                    density="compact"
                                                    class="mb-3"
                                                    multiple
                                                    chips
                                                    closable-chips
                                                    hide-details></v-select>
                                                
                                                <div class="d-flex ga-4 mb-4">
                                                    <v-checkbox v-model="force" :label="$t('adapters.force')"
                                                        hide-details density="compact"></v-checkbox>
                                                    <v-checkbox v-model="upgrade" :label="$t('adapters.upgrade')"
                                                        hide-details density="compact"></v-checkbox>
                                                </div>
                                                <v-btn block color="primary" @click="uploadPackage"
                                                    :loading="processing" :disabled="!uploadFile">
                                                    <v-icon icon="mdi-upload" class="mr-2"></v-icon>
                                                    {{ $t('adapters.uploadAndInstall') }}
                                                </v-btn>
                                            </v-window-item>

                                            <!-- Uninstall -->
                                            <v-window-item value="uninstall">
                                                <v-form @submit.prevent="uninstallPackage">
                                                    <v-text-field v-model="uninstallName"
                                                        :label="$t('adapters.packageName')"
                                                        prepend-inner-icon="mdi-package-variant-remove"
                                                        class="mb-3"></v-text-field>
                                                    <v-checkbox v-model="removeModules"
                                                        :label="$t('adapters.removeLoadedModules')" hide-details
                                                        density="compact" class="mb-4"></v-checkbox>
                                                    <v-btn block color="error" type="submit" :loading="processing"
                                                        :disabled="!uninstallName">
                                                        <v-icon icon="mdi-delete" class="mr-2"></v-icon>
                                                        {{ $t('adapters.uninstallPackage') }}
                                                    </v-btn>
                                                </v-form>
                                            </v-window-item>
                                        </v-window>

                                        <v-expand-transition>
                                            <v-alert v-if="pipMessage" :type="pipMessageType" class="mt-4 pip-alert"
                                                closable density="compact" @click:close="pipMessage = null">
                                                {{ pipMessage }}
                                            </v-alert>
                                        </v-expand-transition>
                                    </v-card-text>
                                </v-card>
                            </v-col>
                        </v-row>
                    </v-card-text>
                </v-window-item>
            </v-window>
        </v-card>

        <!-- Config Dialog -->
        <v-dialog v-model="configDialog" max-width="800px" scrollable :fullscreen="$vuetify.display.smAndDown">
            <v-card :rounded="$vuetify.display.smAndDown ? '0' : 'xl'" class="d-flex flex-column"
                :style="$vuetify.display.smAndDown ? 'height: 100%' : ''">
                <v-card-title class="d-flex align-center pa-3 pa-sm-4">
                    <v-icon icon="mdi-cog" class="mr-2"></v-icon>
                    {{ $t('adapters.configure') }} {{ currentAdapter?.name }}
                    <v-spacer></v-spacer>
                    <v-btn icon="mdi-close" variant="text" size="small" @click="configDialog = false"></v-btn>
                </v-card-title>
                <v-divider></v-divider>
                <v-card-text :style="$vuetify.display.smAndDown ? 'flex: 1; overflow-y: auto;' : 'max-height: 60vh;'"
                    class="pa-3 pa-sm-4">
                    <LoadingSpinner v-if="loadingConfig" :text="$t('system.loadingSystemStatus')" />
                    <v-empty-state v-else-if="!adapterSchema" icon="mdi-file-document-outline"
                        :title="$t('adapters.noSchemaAvailable')"
                        :text="$t('adapters.noConfigurationSchema')"></v-empty-state>
                    <SchemaForm v-else v-model="adapterConfig" :schema="adapterSchema" :root-schema="adapterSchema" />
                </v-card-text>
                <v-divider></v-divider>
                <v-card-actions class="pa-2 pa-sm-4">
                    <v-spacer></v-spacer>
                    <v-btn variant="text" @click="configDialog = false">{{ $t('common.cancel') }}</v-btn>
                    <v-btn color="primary" @click="saveConfig" :loading="savingConfig" :disabled="!adapterSchema">
                        {{ $t('common.save') }}
                    </v-btn>
                </v-card-actions>
            </v-card>
        </v-dialog>
    </v-container>
</template>

<script lang="ts" setup>
import { ref, computed, onMounted, onActivated, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { AdaptersService, PipService, type AdapterMeta, type AdapterType } from '@/client'
import SchemaForm from '@/components/SchemaForm.vue'
import LoadingSpinner from '@/components/LoadingSpinner.vue'

const { t } = useI18n()
const showSnackbar = inject<(text: string, color?: string) => void>('showSnackbar', () => { })

// Adapter type helpers
const getAdapterTypeColor = (type: AdapterType): string => {
    switch (type) {
        case 'getter': return 'success'
        case 'pusher': return 'info'
        case 'processer': return 'warning'
        default: return 'primary'
    }
}

const getAdapterTypeIcon = (type: AdapterType): string => {
    switch (type) {
        case 'getter': return 'mdi-download-outline'
        case 'pusher': return 'mdi-upload-outline'
        case 'processer': return 'mdi-cog-outline'
        default: return 'mdi-puzzle-outline'
    }
}

const tab = ref('adapters')
const adapters = ref<AdapterMeta[]>([])
const loadingAdapters = ref(false)

// Config State
const configDialog = ref(false)
const currentAdapter = ref<AdapterMeta | null>(null)
const adapterSchema = ref<any>(null)
const adapterConfig = ref<any>({})
const loadingConfig = ref(false)
const savingConfig = ref(false)

// Pip State
const indexes = ref<string[]>([])
const newIndexUrl = ref('')
const addingUrl = ref(false)

// Index selection for install/upload
const selectedIndexUrl = ref<string | null>(null)
const selectedExtraIndexUrls = ref<string[]>([])

// Computed options for index URL selection (includes default PyPI option)
const indexUrlOptions = computed(() => {
    return [
        { title: t('adapters.defaultPyPI'), value: null },
        ...indexes.value.map(url => ({ title: url, value: url }))
    ]
})

const pipActionTab = ref('install')
const installSpec = ref('')
const force = ref(false)
const upgrade = ref(false)
const uploadFile = ref<File[] | null>(null)

const uninstallName = ref('')
const removeModules = ref(true)

const processing = ref(false)
const pipMessage = ref<string | null>(null)
const pipMessageType = ref<'success' | 'error'>('success')

onMounted(async () => {
    loadingAdapters.value = true
    try {
        const list = await AdaptersService.listAdaptersApiV1AdaptersGet()
        if (list) adapters.value = list
    } catch (e) {
        console.error(e)
    } finally {
        loadingAdapters.value = false
    }

    loadIndexes()
})

onActivated(async () => {
    loadingAdapters.value = true
    try {
        const list = await AdaptersService.listAdaptersApiV1AdaptersGet()
        if (list) adapters.value = list
    } catch (e) {
        console.error(e)
    } finally {
        loadingAdapters.value = false
    }
    loadIndexes()
})

const openConfig = async (adapter: AdapterMeta) => {
    currentAdapter.value = adapter
    configDialog.value = true
    loadingConfig.value = true
    adapterSchema.value = null
    adapterConfig.value = {}

    try {
        const [schema, config] = await Promise.all([
            AdaptersService.getAdapterConfigSchemaApiV1AdaptersAdapterNameConfigSchemaGet({ adapterName: adapter.name })
                .catch(() => null),
            AdaptersService.getAdapterConfigApiV1AdaptersAdapterNameConfigGet({ adapterName: adapter.name })
                .catch(() => ({}))
        ])
        adapterSchema.value = schema
        adapterConfig.value = config || {}
    } catch (e) {
        console.error(e)
    } finally {
        loadingConfig.value = false
    }
}

const saveConfig = async () => {
    if (!currentAdapter.value) return
    savingConfig.value = true
    try {
        await AdaptersService.setAdapterConfigApiV1AdaptersAdapterNameConfigPut({
            adapterName: currentAdapter.value.name,
            requestBody: adapterConfig.value
        })
        configDialog.value = false
    } catch (e) {
        console.error(e)
        showSnackbar('Failed to save configuration', 'error')
    } finally {
        savingConfig.value = false
    }
}

const loadIndexes = async () => {
    try {
        indexes.value = await PipService.listIndexesApiV1PipIndexesGet({}) || []
    } catch (e) { console.error(e) }
}

const addIndex = async () => {
    if (!newIndexUrl.value) return
    addingUrl.value = true
    try {
        await PipService.addIndexApiV1PipIndexesUrlPost({ url: newIndexUrl.value })
        newIndexUrl.value = ''
        await loadIndexes()
    } catch (e) {
        console.error(e)
    } finally {
        addingUrl.value = false
    }
}

const removeIndex = async (url: string) => {
    if (!confirm('Remove URL?')) return
    try {
        await PipService.deleteIndexApiV1PipIndexesUrlDelete({ url })
        await loadIndexes()
    } catch (e) { console.error(e) }
}

const installPackage = async () => {
    if (!installSpec.value) return
    processing.value = true
    pipMessage.value = null
    try {
        const result = await PipService.installPackageApiV1PipPkgsSpecPost({
            spec: installSpec.value,
            force: force.value,
            upgrade: upgrade.value,
            indexUrl: selectedIndexUrl.value ?? undefined,
            extraIndexUrls: selectedExtraIndexUrls.value.length > 0 ? selectedExtraIndexUrls.value : undefined
        })
        pipMessage.value = result.output || `Successfully installed ${result.target}`
        pipMessageType.value = 'success'
        installSpec.value = ''
    } catch (e: any) {
        console.error(e)
        const errorOutput = e?.body?.detail || 'Installation failed'
        pipMessage.value = errorOutput
        pipMessageType.value = 'error'
    } finally {
        processing.value = false
    }
}

const uploadPackage = async () => {
    const files = uploadFile.value

    // Handle different possible formats from v-file-input
    let file: File | undefined
    if (files instanceof File) {
        file = files
    } else if (Array.isArray(files) && files.length > 0) {
        file = files[0]
    } else if (files && typeof files === 'object') {
        const fileList = files as unknown as FileList
        if (fileList.length > 0) {
            file = fileList[0]
        }
    }

    if (!file) {
        pipMessage.value = 'Please select a file first'
        pipMessageType.value = 'error'
        return
    }

    processing.value = true
    pipMessage.value = 'Uploading...'
    try {
        const result = await PipService.installPackageByWhlApiV1PipPkgsWhlPost({
            formData: { file: file },
            force: force.value,
            upgrade: upgrade.value,
            indexUrl: selectedIndexUrl.value ?? undefined,
            extraIndexUrls: selectedExtraIndexUrls.value.length > 0 ? selectedExtraIndexUrls.value : undefined
        })
        pipMessage.value = result.output || `Successfully installed ${result.target}`
        pipMessageType.value = 'success'
        uploadFile.value = null
    } catch (e: any) {
        console.error(e)
        const errorOutput = e?.body?.output || e?.body?.detail || 'Upload failed'
        pipMessage.value = errorOutput
        pipMessageType.value = 'error'
    } finally {
        processing.value = false
    }
}

const uninstallPackage = async () => {
    if (!uninstallName.value) return
    processing.value = true
    pipMessage.value = null
    try {
        const result = await PipService.uninstallPackageApiV1PipPkgsPackageNameDelete({
            packageName: uninstallName.value,
            removeLoadedModules: removeModules.value
        })
        pipMessage.value = result.output || `Successfully uninstalled ${result.target}`
        pipMessageType.value = 'success'
        uninstallName.value = ''
    } catch (e: any) {
        console.error(e)
        const errorOutput = e?.body?.output || e?.body?.detail || 'Uninstall failed'
        pipMessage.value = errorOutput
        pipMessageType.value = 'error'
    } finally {
        processing.value = false
    }
}
</script>

<style scoped>
.card-outlined {
    border: 1px solid rgba(0, 0, 0, 0.12);
}

.pip-section-card {
    border: 1px solid rgba(0, 0, 0, 0.15) !important;
    border-radius: 6px !important;
}

:root.v-theme--dark .pip-section-card {
    border-color: rgba(255, 255, 255, 0.15) !important;
}

/* Tab styling - rounded top, flat bottom */
:deep(.v-tabs .v-tab) {
    border-radius: 8px 8px 0 0 !important;
}

/* Fix v-window overflow clipping text field labels */
.pip-section-card :deep(.v-window) {
    overflow: visible;
}

.pip-section-card :deep(.v-window__container) {
    overflow: visible;
}

.pip-section-card :deep(.v-window-item) {
    overflow: visible;
}

/* Pip alert text wrapping */
.pip-alert {
    white-space: pre-wrap;
    word-break: break-word;
}

.pip-alert :deep(.v-alert__content) {
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: break-word;
}
</style>
