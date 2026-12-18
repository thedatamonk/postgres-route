<script setup lang="ts">
import { onMounted, ref } from "vue";

const props = defineProps<{ code: string }>();
const box = ref<HTMLElement>();
const source = decodeURIComponent(props.code);

onMounted(async () => {
  const { default: mermaid } = await import("mermaid"); // large, so only on pages with a diagram
  await document.fonts.ready; // or the labels are measured with the wrong font
  mermaid.initialize({
    startOnLoad: false,
    theme: "base",
    themeVariables: { fontFamily: "IBM Plex Sans", primaryColor: "#e6eef5", primaryBorderColor: "#336791", primaryTextColor: "#14202b", lineColor: "#52626f", tertiaryColor: "#f4f6f8" },
  });
  const { svg } = await mermaid.render(`mermaid-${Math.random().toString(36).slice(2)}`, source);
  box.value!.innerHTML = svg;
});
</script>

<template>
  <div ref="box" class="mermaid"><pre>{{ source }}</pre></div>
</template>
