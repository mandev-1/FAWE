<template>
  <header class="fawe-header bg-[#080808] text-white border-b border-[#1D1D1D]">
    <div class="max-w-[1440px] mx-auto px-4 sm:px-6 h-12 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2 sm:gap-4 min-w-0">
        <a
          href="https://martinman.dev/"
          class="mono text-[10px] sm:text-[11px] whitespace-nowrap text-[#CCCCCC] hover:text-[#FFD000] focus-visible:text-[#FFD000] py-2"
        >
          <span aria-hidden="true" class="text-[#FFD000]">←</span> martinman.dev
        </a>
        <button
          type="button"
          class="flex items-center shrink-0 group focus:outline-none"
          title="Resetovat zobrazení"
          @click="emit('home')"
        >
          <svg
            class="h-6 w-auto text-white group-hover:text-[#FFD000] transition-colors"
            viewBox="0 0 118 26"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-label="Logo FAWE"
          >
            <rect x="0.5" y="0.5" width="117" height="25" rx="2" stroke="currentColor" stroke-width="1.3" stroke-opacity="0.28" />
            <text x="8" y="18.5" fill="currentColor" font-weight="800" font-size="16" letter-spacing="-0.06em">FA</text>
            <path d="M51 5L44 21M58 5L51 21" stroke="#FFD000" stroke-width="2.4" stroke-linecap="square" />
            <text x="63" y="18.5" fill="currentColor" class="mono" font-weight="600" font-size="15" letter-spacing="-0.03em">WE</text>
            <circle cx="105" cy="13" r="3" fill="#00D26A" />
          </svg>
        </button>

        <nav
          aria-label="Hlavní kategorie"
          class="hidden xl:flex items-center gap-4 mono text-[10.5px] uppercase tracking-[0.04em]"
        >
          <button type="button" class="nav-link whitespace-nowrap" @click="emit('home')">// DOMŮ</button>
          <button type="button" class="nav-link whitespace-nowrap" @click="emit('open-pdf')">// PDF</button>
          <button type="button" class="nav-link whitespace-nowrap" @click="emit('open-xlsx')">// EXCEL</button>
          <div class="relative">
            <button
              type="button"
              class="nav-link whitespace-nowrap"
              :class="{ active: settingsOpen }"
              :aria-expanded="settingsOpen"
              @click="toggle('settings')"
            >
              // NASTAVENÍ
            </button>
            <div v-if="settingsOpen" class="menu-panel">
              <button type="button" class="menu-item" @click="choose('forget')">Zapomenout uložená data…</button>
            </div>
          </div>
        </nav>
      </div>

      <div class="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          title="Soukromí a verze"
          class="w-7 h-7 rounded-full border border-[#3A3A3A] text-[#B0B0B0] hover:text-white hover:border-[#FFD000] transition-colors flex items-center justify-center mono text-[11px] font-semibold"
          :aria-expanded="infoOpen"
          @click="toggle('info')"
        >
          i
        </button>
        <div
          v-if="infoOpen"
          class="menu-panel info-panel"
          role="dialog"
          aria-label="O aplikaci"
        >
          <p>
            Soubory ani podpisy se nikam nenahrávají — vše zůstává v tomto prohlížeči,
            šifrovaně (AES-256-GCM s post-kvantovou obálkou ML-KEM-768).
          </p>
          <p class="mono text-[10px] text-[#9A9A9A] mt-2">build {{ build }}</p>
        </div>

        <div
          v-if="docLabel"
          class="hidden sm:inline-flex items-center gap-2 bg-[#141414] border border-[#2F2F2F] rounded-full px-3 py-1 mono text-[10px] font-semibold text-white tracking-[0.04em]"
        >
          <span class="live-dot" />
          <span>{{ docLabel }}</span>
        </div>

        <button
          type="button"
          class="xl:hidden p-1.5 border border-[#2E2E2E] rounded-[3px] text-[#CCCCCC] hover:text-white"
          aria-label="Otevřít nabídku"
          :aria-expanded="mobileOpen"
          @click="toggle('mobile')"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
      </div>
    </div>

    <div v-if="mobileOpen" class="xl:hidden border-t border-[#1F1F1F] bg-[#0B0B0B] px-4 py-3">
      <div class="flex flex-wrap gap-x-4 gap-y-2.5 mono text-[11px] uppercase tracking-[0.04em]">
        <button type="button" class="mobile-nav-link text-white" @click="choose('home')">// DOMŮ</button>
        <button type="button" class="mobile-nav-link" @click="choose('open-pdf')">// PDF</button>
        <button type="button" class="mobile-nav-link" @click="choose('open-xlsx')">// EXCEL</button>
        <button type="button" class="mobile-nav-link" @click="choose('forget')">Zapomenout data</button>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{ docLabel: string | null }>()

const emit = defineEmits<{
  home: []
  'open-pdf': []
  'open-xlsx': []
  forget: []
}>()

const build = useRuntimeConfig().public.faweBuild as string

const settingsOpen = ref(false)
const infoOpen = ref(false)
const mobileOpen = ref(false)

function toggle(which: 'settings' | 'info' | 'mobile') {
  settingsOpen.value = which === 'settings' ? !settingsOpen.value : false
  infoOpen.value = which === 'info' ? !infoOpen.value : false
  mobileOpen.value = which === 'mobile' ? !mobileOpen.value : false
}

function choose(action: 'home' | 'open-pdf' | 'open-xlsx' | 'forget') {
  settingsOpen.value = false
  mobileOpen.value = false
  if (action === 'forget') emit('forget')
  else emit(action)
}
</script>

<style scoped>
.fawe-header {
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  flex-shrink: 0;
  position: relative;
  z-index: 40;
}

.mono {
  font-family: ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, monospace;
  font-variant-numeric: tabular-nums;
}

.live-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background-color: #00D26A;
  box-shadow: 0 0 6px rgba(0, 210, 106, 0.78);
  display: inline-block;
  flex-shrink: 0;
}

.nav-link {
  position: relative;
  color: #9A9A9A;
  transition: color 0.15s ease;
}

.nav-link:hover,
.nav-link.active {
  color: #ffffff;
}

.nav-link.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -15px;
  height: 2px;
  background: #ffd000;
}

.mobile-nav-link {
  color: #9a9a9a;
  transition: color 0.15s ease;
}

.mobile-nav-link:hover,
.mobile-nav-link.text-white {
  color: #ffffff;
}

.menu-panel {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  min-width: 220px;
  background: #0b0b0b;
  border: 1px solid #2f2f2f;
  border-radius: 6px;
  padding: 6px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  z-index: 50;
}

.info-panel {
  left: auto;
  right: 0;
  width: 280px;
  padding: 12px 14px;
  font-size: 12px;
  line-height: 1.55;
  color: #cccccc;
}

.menu-item {
  display: block;
  width: 100%;
  text-align: left;
  padding: 8px 10px;
  border-radius: 4px;
  font-size: 12px;
  color: #dddddd;
}

.menu-item:hover {
  background: #1a1a1a;
  color: #ffffff;
}
</style>
