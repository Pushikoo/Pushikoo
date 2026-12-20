<template>
    <v-form class="schema-form">
        <vjsf v-model="value" :schema="schema" :options="resolvedOptions" />
    </v-form>
</template>

<script setup lang="ts">
import { computed, toRefs, withDefaults } from 'vue'
import Vjsf from '@koumoul/vjsf'

const props = withDefaults(defineProps<{
    modelValue: any
    schema: object
    rootSchema?: object
    options?: Record<string, unknown>
}>(), {
    options: () => ({}),
})

const emit = defineEmits<{
    (e: 'update:modelValue', value: any): void
}>()

const { schema, rootSchema, options } = toRefs(props)

const value = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val),
})

const resolvedOptions = computed(() => {
    const baseOptions = options.value ?? {}
    return {
        ...baseOptions,
        rootSchema: rootSchema.value ?? (baseOptions as { rootSchema?: object }).rootSchema ?? schema.value,
    }
})
</script>

<style scoped>
.schema-form {
    width: 100%;
}
</style>
