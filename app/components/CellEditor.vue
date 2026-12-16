<script setup lang="ts">
/**
 * Text area laid over a worksheet cell. Enter / Tab save and move like Excel;
 * Shift+Enter or Alt+Enter insert a line break.
 */
import type { CellMove } from '~/composables/useXlsxCellEditor'

const props = defineProps<{
  /** Identifies the edited cell; when it changes the text is selected again. */
  cellKey: string
  /** Position and size in the page's CSS px. */
  rect: { x: number; y: number; w: number; h: number }
  fontPx: number
  /** Wrap long text like the cell does (otherwise it scrolls sideways). */
  wrap: boolean
}>()

const model = defineModel<string>({ required: true })

const emit = defineEmits<{
  commit: [move?: CellMove]
  cancel: []
}>()

const fieldRef = ref<HTMLTextAreaElement | null>(null)

function focusAndSelect() {
  fieldRef.value?.focus()
  fieldRef.value?.select()
}

onMounted(focusAndSelect)
// Same instance moves between cells (Enter / Tab), so it never loses focus in between.
watch(() => props.cellKey, () => nextTick(focusAndSelect))

function insertLineBreak(el: HTMLTextAreaElement) {
  el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end')
  model.value = el.value
}

function onKeydown(e: KeyboardEvent) {
  const el = e.target as HTMLTextAreaElement
  if (e.key === 'Enter') {
    e.preventDefault()
    if (e.shiftKey || e.altKey) insertLineBreak(el)
    else emit('commit', 'down')
  } else if (e.key === 'Tab') {
    e.preventDefault()
    emit('commit', e.shiftKey ? 'left' : 'right')
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('cancel')
  }
}

const style = computed(() => ({
  left: `${props.rect.x}px`,
  top: `${props.rect.y}px`,
  width: `${props.rect.w}px`,
  height: `${props.rect.h}px`,
  fontSize: `${props.fontPx}px`,
}))
</script>

<template>
  <textarea
    ref="fieldRef"
    v-model="model"
    class="cell-editor"
    :wrap="wrap ? 'soft' : 'off'"
    autocomplete="off"
    spellcheck="false"
    :style="style"
    @keydown="onKeydown"
    @blur="emit('commit')"
    @pointerdown.stop
    @click.stop
  />
</template>

<style scoped>
.cell-editor {
  position: absolute;
  z-index: 5;
  box-sizing: border-box;
  min-height: 1.6em;
  margin: 0;
  padding: 2px 3px;
  line-height: 1.2;
  font-family: Calibri, Carlito, Arial, sans-serif;
  color: #000;
  background: #fff;
  border: 2px solid #217346;
  outline: none;
  resize: none;
  overflow: auto;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
}
</style>
