<template>
  <small v-if="build" class="build-stamp" :aria-label="`Verze FAWE ${build}`">v{{ build }}</small>
</template>

<script setup lang="ts">
const build = useRuntimeConfig().public.faweBuild as string
</script>

<style scoped>
/* Fixed bottom-center pill, same idea as Budget Tracker's version stamp. */
.build-stamp {
  position: fixed;
  inset-inline: 0;
  bottom: calc(7px + env(safe-area-inset-bottom));
  width: fit-content;
  margin-inline: auto;
  padding: 2px 8px;
  border-radius: 99px;
  background: rgba(231, 229, 229, 0.88);
  backdrop-filter: blur(6px);
  z-index: 30;
  pointer-events: none;
  user-select: none;
  font-family: ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.5;
  letter-spacing: 0.045em;
  color: #6b7280;
}
</style>
