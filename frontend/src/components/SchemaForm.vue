<template>
    <div class="schema-form">
        <!-- Top-level: Use expansion panels for root object properties -->
        <template v-if="isRoot && effectiveSchema.type === 'object' && effectiveSchema.properties">
            <v-expansion-panels v-model="expandedPanels" variant="accordion" multiple class="schema-expansion-panels">
                <template v-for="(propKey, index) in propertyKeys" :key="propKey">
                    <v-expansion-panel>
                        <v-expansion-panel-title>
                            <span class="text-subtitle-1 font-weight-medium">{{
                                resolveSchema(effectiveSchema.properties[propKey]).title ||
                                formatKey(propKey) }}</span>
                            <span v-if="resolveSchema(effectiveSchema.properties[propKey]).description"
                                class="text-caption text-medium-emphasis ml-2">
                                — {{ resolveSchema(effectiveSchema.properties[propKey]).description }}
                            </span>
                        </v-expansion-panel-title>
                        <v-expansion-panel-text>
                            <SchemaForm v-model="modelValue[propKey]" :schema="effectiveSchema.properties[propKey]"
                                :root-schema="rootSchema" :depth="1" />
                        </v-expansion-panel-text>
                    </v-expansion-panel>
                    <v-divider v-if="index < propertyKeys.length - 1" color="background" />
                </template>
            </v-expansion-panels>
        </template>

        <!-- Nested Objects: Use headings and dividers -->
        <template v-else-if="effectiveSchema.type === 'object' && effectiveSchema.properties">
            <div :class="['nested-object', depth > 1 ? 'ml-4' : '']">
                <template v-for="(propSchema, propKey) in effectiveSchema.properties" :key="propKey">
                    <div class="mb-4">
                        <!-- Section heading for nested objects -->
                        <component v-if="resolveSchema(propSchema).type === 'object'" :is="headingTag"
                            class="text-body-1 font-weight-medium mb-2">
                            {{ resolveSchema(propSchema).title || formatKey(propKey) }}
                        </component>
                        <div v-if="resolveSchema(propSchema).type === 'object' && resolveSchema(propSchema).description"
                            class="text-caption text-medium-emphasis mb-3">
                            {{ resolveSchema(propSchema).description }}
                        </div>

                        <SchemaForm v-model="modelValue[propKey]" :schema="propSchema" :root-schema="rootSchema"
                            :depth="depth + 1"
                            :label="resolveSchema(propSchema).type !== 'object' ? (resolveSchema(propSchema).title || formatKey(propKey)) : undefined" />
                    </div>
                </template>
            </div>
        </template>

        <!-- Primitive: String -->
        <v-text-field v-else-if="effectiveSchema.type === 'string'" v-model="modelValue"
            :label="label || effectiveSchema.title" :hint="effectiveSchema.description"
            :placeholder="effectiveSchema.default !== undefined ? String(effectiveSchema.default) : undefined"
            persistent-hint variant="outlined" density="comfortable" class="mb-2" />

        <!-- Primitive: Boolean -->
        <v-switch v-else-if="effectiveSchema.type === 'boolean'" v-model="modelValue"
            :label="label || effectiveSchema.title" :hint="effectiveSchema.description" persistent-hint color="primary"
            density="comfortable" class="mb-2" />

        <!-- Primitive: Number/Integer -->
        <v-text-field v-else-if="effectiveSchema.type === 'integer' || effectiveSchema.type === 'number'"
            v-model.number="modelValue" :label="label || effectiveSchema.title" :hint="effectiveSchema.description"
            :placeholder="effectiveSchema.default !== undefined ? String(effectiveSchema.default) : undefined"
            persistent-hint type="number" variant="outlined" density="comfortable" class="mb-2" />

        <!-- Array Type -->
        <div v-else-if="effectiveSchema.type === 'array'" class="mb-4">
            <div class="d-flex align-center mb-2">
                <span class="text-body-2 font-weight-medium">{{ label || effectiveSchema.title }}: </span>
                <span v-if="effectiveSchema.description" class="text-caption text-medium-emphasis ml-2">
                    {{ effectiveSchema.description }}
                </span>
                <v-spacer />
                <v-btn variant="tonal" size="small" prepend-icon="mdi-plus" color="primary" @click="addArrayItem">
                    Add
                </v-btn>
            </div>


            <v-card variant="flat" class="schema-list-card pa-0 ml-3"
                v-if="Array.isArray(modelValue) && modelValue.length > 0">
                <v-list density="compact" class="pa-0">
                    <template v-for="(_item, index) in modelValue" :key="index">
                        <v-list-item class="px-3 py-2">
                            <template v-if="resolveSchema(effectiveSchema.items).type === 'string' ||
                                resolveSchema(effectiveSchema.items).type === 'number' ||
                                resolveSchema(effectiveSchema.items).type === 'integer'">
                                <v-text-field v-model="modelValue[index]"
                                    :type="resolveSchema(effectiveSchema.items).type === 'string' ? 'text' : 'number'"
                                    density="compact" variant="outlined" hide-details single-line class="flex-grow-1" />
                            </template>
                            <template v-else>
                                <SchemaForm v-model="modelValue[index]" :schema="effectiveSchema.items"
                                    :root-schema="rootSchema" :depth="depth + 1" />
                            </template>
                            <template v-slot:append>
                                <v-btn icon="mdi-close" color="error" variant="text" size="x-small" class="ml-2"
                                    @click="removeArrayItem(index)" />
                            </template>
                        </v-list-item>
                        <v-divider v-if="index < modelValue.length - 1" />
                    </template>
                </v-list>
            </v-card>
            <div v-else class="text-caption text-medium-emphasis text-center py-4 schema-empty-state ml-3">
                No items yet
            </div>
        </div>

        <!-- Object with additionalProperties (Dictionary) -->
        <div v-else-if="effectiveSchema.type === 'object' && effectiveSchema.additionalProperties && !effectiveSchema.properties"
            class="mb-4">
            <div class="d-flex align-center mb-2">
                <span class="text-body-2 font-weight-medium">{{ label || effectiveSchema.title || 'Key-Value Pairs'
                }}</span>
                <v-spacer />
                <v-btn variant="tonal" size="small" prepend-icon="mdi-plus" color="primary" @click="addDictEntry">
                    Add
                </v-btn>
            </div>
            <v-card variant="flat" class="schema-list-card pa-0 ml-3" v-if="dictEntries.length > 0">
                <v-list density="compact" class="pa-0">
                    <template v-for="(entry, index) in dictEntries" :key="index">
                        <v-list-item class="px-3 py-2">
                            <template v-slot:default>
                                <div class="d-flex align-center gap-2 w-100">
                                    <v-text-field :model-value="entry.key"
                                        @update:model-value="updateDictKey(index, $event)" density="compact"
                                        variant="outlined" hide-details single-line placeholder="key"
                                        style="flex: 0 0 140px;" />
                                    <span class="text-medium-emphasis mx-1">:</span>
                                    <v-text-field :model-value="entry.value"
                                        @update:model-value="updateDictValueByIndex(index, $event)" density="compact"
                                        variant="outlined" hide-details single-line placeholder="value"
                                        style="flex: 1 1 auto;" />
                                </div>
                            </template>
                            <template v-slot:append>
                                <v-btn icon="mdi-close" color="error" variant="text" size="x-small"
                                    @click="removeDictEntryByIndex(index)" />
                            </template>
                        </v-list-item>
                        <v-divider v-if="index < dictEntries.length - 1" />
                    </template>
                </v-list>
            </v-card>
            <div v-else class="text-caption text-medium-emphasis text-center py-4 schema-empty-state ml-3">
                No entries yet
            </div>
        </div>

        <!-- Fallback -->
        <v-alert v-else type="info" density="compact" variant="tonal" class="mb-2">
            <span class="text-caption">{{ label || effectiveSchema.title || 'Unknown' }}: Unsupported schema type "{{
                effectiveSchema.type }}"</span>
        </v-alert>
    </div>
</template>

<script lang="ts" setup>
import { computed, ref, onMounted } from 'vue'

const props = withDefaults(defineProps<{
    modelValue: any
    schema: any
    rootSchema?: any
    label?: string
    depth?: number
}>(), {
    depth: 0
})

const emit = defineEmits(['update:modelValue'])

const modelValue = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
})

// Is this the root level?
const isRoot = computed(() => props.depth === 0)

// Default all panels to open (use ref so they can be toggled)
const expandedPanels = ref<number[]>([])

onMounted(() => {
    const schema = resolveSchema(props.schema)
    if (schema.type === 'object' && schema.properties) {
        expandedPanels.value = Object.keys(schema.properties).map((_, i) => i)
    }
})

// Dynamic heading based on depth
const headingTag = computed(() => {
    const tags = ['h3', 'h4', 'h5', 'h6']
    return tags[Math.min(props.depth, tags.length - 1)]
})

// Resolve $ref in schema
const resolveSchema = (schema: any): any => {
    if (!schema) return {}
    if (schema.$ref) {
        const root = props.rootSchema || props.schema
        const path = schema.$ref.split('/').slice(1)
        let current = root
        for (const segment of path) {
            if (current && current[segment]) {
                current = current[segment]
            } else {
                console.warn(`Could not resolve ref: ${schema.$ref}`)
                return schema
            }
        }
        return current
    }
    return schema
}

const effectiveSchema = computed(() => resolveSchema(props.schema))

const rootSchema = computed(() => props.rootSchema || props.schema)

// Get property keys for iteration
const propertyKeys = computed(() => {
    if (effectiveSchema.value.type === 'object' && effectiveSchema.value.properties) {
        return Object.keys(effectiveSchema.value.properties)
    }
    return []
})

// Format property key to readable label
const formatKey = (key: string | number): string => {
    return String(key)
        .replace(/_/g, ' ')
        .replace(/([A-Z])/g, ' $1')
        .replace(/^./, str => str.toUpperCase())
        .trim()
}

// Array operations
const addArrayItem = () => {
    const itemsSchema = resolveSchema(effectiveSchema.value.items)
    let defaultVal: any = null

    if (itemsSchema.type === 'string') defaultVal = ''
    else if (itemsSchema.type === 'object') defaultVal = {}
    else if (itemsSchema.type === 'array') defaultVal = []
    else if (itemsSchema.type === 'boolean') defaultVal = false
    else if (itemsSchema.type === 'number' || itemsSchema.type === 'integer') defaultVal = 0

    const newVal = [...(modelValue.value || []), defaultVal]
    emit('update:modelValue', newVal)
}

const removeArrayItem = (index: number) => {
    const newVal = [...(modelValue.value || [])]
    newVal.splice(index, 1)
    emit('update:modelValue', newVal)
}

// Dictionary operations - use array of {key, value} for inline editing
const dictEntries = computed(() => {
    const obj = modelValue.value || {}
    return Object.entries(obj).map(([k, v]) => ({ key: k, value: v }))
})

const syncDictToModel = (entries: Array<{ key: string, value: any }>) => {
    const newObj: Record<string, any> = {}
    for (const entry of entries) {
        if (entry.key) { // Only include entries with non-empty keys
            newObj[entry.key] = entry.value
        }
    }
    emit('update:modelValue', newObj)
}

const addDictEntry = () => {
    const entries = [...dictEntries.value, { key: '', value: '' }]
    syncDictToModel(entries)
}

const updateDictKey = (index: number, newKey: string) => {
    const entries = [...dictEntries.value]
    const entry = entries[index]
    if (!entry) return
    entries[index] = { key: newKey, value: entry.value }
    syncDictToModel(entries)
}

const updateDictValueByIndex = (index: number, newValue: any) => {
    const entries = [...dictEntries.value]
    const entry = entries[index]
    if (!entry) return
    entries[index] = { key: entry.key, value: newValue }
    syncDictToModel(entries)
}

const removeDictEntryByIndex = (index: number) => {
    const entries = [...dictEntries.value]
    entries.splice(index, 1)
    syncDictToModel(entries)
}
</script>

<script lang="ts">
export default {
    name: 'SchemaForm'
}
</script>

<style scoped>
.schema-form {
    width: 100%;
}

.nested-object {
    border-left: 2px solid rgba(var(--v-theme-primary), 0.2);
    padding-left: 16px;
}

.gap-2 {
    gap: 8px;
}

.schema-list-card {
    border: 1px solid rgba(0, 0, 0, 0.12) !important;
    border-radius: 6px !important;
}

.schema-empty-state {
    border: 1px dashed rgba(0, 0, 0, 0.12);
    border-radius: 6px;
}

/* Dark mode adjustments */
:root.v-theme--dark .schema-list-card {
    border-color: rgba(255, 255, 255, 0.12) !important;
}

:root.v-theme--dark .schema-empty-state {
    border-color: rgba(255, 255, 255, 0.12);
}
</style>
