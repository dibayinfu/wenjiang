<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { IconCalendar, IconClose, IconLocation, IconSend } from '@arco-design/web-vue/es/icon';
import PageHeader from '../components/PageHeader.vue';
import { useAppStore } from '../stores/app';
import { collectionVehicles } from '../mock/collection-vehicles';
import { collectionApi, collectionAuth } from '../utils/collection-auth';
import type { CollectionFencePoint, CollectionRecord } from '../utils/collection-import';
import { createCollectionMap, type CollectionMap } from '../utils/collection-map';
import { uniqueCollectionMerchant } from '../utils/collection-matching';
import { collectionNavigationUrl } from '../utils/collection-navigation';
import { COLLECTION_MIN_DATE, collectionToday, createTagAnomalyLoader } from '../utils/collection-online';
import { formatRouteTime, routeTimestamp } from '../utils/route-playback';

defineOptions({ name: 'WenjiangTagAnomalies' });

const app = useAppStore();
const plateOptions = collectionVehicles.map(vehicle => vehicle.label);
const plate = ref(plateOptions[0]!);
const date = ref(collectionToday(new Date(Date.now() - 86400000)));
const touchCalendar = window.matchMedia('(max-width: 767px), (pointer: coarse)');
const compactCalendar = ref(touchCalendar.matches);
const calendarOpen = ref(false);
function updateCalendarMode(event: MediaQueryListEvent) {
  compactCalendar.value = event.matches;
  calendarOpen.value = false;
}
touchCalendar.addEventListener('change', updateCalendarMode);
onScopeDispose(() => touchCalendar.removeEventListener('change', updateCalendarMode));
const mode = ref<'list' | 'map'>('list');
const rows = shallowRef<CollectionRecord[]>([]);
const fences = shallowRef<CollectionFencePoint[]>([]);
const loadAnomalies = createTagAnomalyLoader(collectionApi, () => collectionAuth.token);
const loading = ref(false);
const error = ref('');
const reload = ref(0);
const mapElement = ref<HTMLElement>();
const mapPopup = ref<HTMLElement>();
const map = shallowRef<CollectionMap>();
const mapLoading = ref(false);
const mapError = ref('');
const retryMap = ref(0);
const active = ref(true);
let recordsController: AbortController | undefined;
const selectedPoint = shallowRef<CollectionRecord[]>([]);
const focusedRecord = shallowRef<CollectionRecord>();
const navigationLinks = computed(() => {
  const position = selectedPoint.value[0]?.position;
  if (position) return {
    app: collectionNavigationUrl(position, true),
    web: collectionNavigationUrl(position, false),
  };
});

const anomalies = computed(() => rows.value
  .filter(row => /^0+$/.test(row.rfid.trim()))
  .sort((a, b) => b.createTime.localeCompare(a.createTime) || a.id - b.id));
const points = computed(() => {
  const groups = new Map<string, { position: [number, number]; records: CollectionRecord[] }>();
  for (const row of anomalies.value) {
    if (!row.position) continue;
    const key = row.position.join(',');
    let point = groups.get(key);
    if (!point) {
      point = { position: row.position, records: [] };
      groups.set(key, point);
    }
    point.records.push(row);
  }
  return [...groups.values()];
});
const merchantByPosition = computed(() => new Map(
  points.value.map(point => [point.position.join(','), uniqueCollectionMerchant(point.position, fences.value)]),
));

function disabledOnlineDate(value: Date) {
  const day = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  return day < COLLECTION_MIN_DATE || day > collectionToday();
}

watch([date, plate, reload, active], async ([day, plateNumber, , visible], _, onCleanup) => {
  if (!visible) return;
  const controller = new AbortController();
  recordsController = controller;
  onCleanup(() => controller.abort());
  selectedPoint.value = [];
  focusedRecord.value = undefined;
  rows.value = [];
  fences.value = [];
  error.value = '';
  loading.value = true;
  try {
    const vehicle = collectionVehicles.find(item => item.label === plateNumber);
    if (!vehicle) throw new Error('请选择有效车辆。');
    const result = await loadAnomalies(vehicle, day, controller.signal);
    if (!controller.signal.aborted) {
      fences.value = result.fences;
      rows.value = result.records;
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : '无法读取收运明细。';
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}, { immediate: true });

async function showRecord(row: CollectionRecord) {
  if (!row.position) return;
  focusedRecord.value = row;
  selectedPoint.value = points.value.find(point => point.records.includes(row))?.records ?? [];
  mode.value = 'map';
  map.value?.locate(18, row.position);
  await revealMapPopup();
}

async function revealMapPopup() {
  await nextTick();
  mapPopup.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function closeMapPopup() {
  selectedPoint.value = [];
  focusedRecord.value = undefined;
}

function merchantLabel(row: CollectionRecord) {
  const matched = row.position && merchantByPosition.value.get(row.position.join(','));
  if (matched) return matched;
  if (row.merchantName !== '—') return `${row.merchantName}（附近）`;
  return row.position ? '未记录商户（附近）' : '未记录商户';
}

function mobileTime(value: string) {
  const timestamp = routeTimestamp(value);
  return timestamp === undefined ? '时间未记录' : formatRouteTime(timestamp);
}

onActivated(() => { active.value = true; });
onDeactivated(() => {
  active.value = false;
  recordsController?.abort();
  rows.value = [];
  fences.value = [];
});

watch([mapElement, points, retryMap, active], async ([element, groups, , visible], _, onCleanup) => {
  mapError.value = '';
  mapLoading.value = false;
  const first = groups[0];
  if (!element || !first || !visible) return;
  const surface = document.createElement('div');
  surface.style.height = '100%';
  element.append(surface);
  let cancelled = false;
  let instance: CollectionMap | undefined;
  let observer: ResizeObserver | undefined;
  onCleanup(() => {
    cancelled = true;
    observer?.disconnect();
    instance?.destroy();
    surface.remove();
    map.value = undefined;
  });

  mapLoading.value = true;
  try {
    const ready = await createCollectionMap('baidu', surface, first.position);
    if (cancelled) {
      ready.destroy();
      return;
    }
    instance = ready;
    for (const point of groups) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tag-anomaly-marker';
      button.textContent = String(point.records.length);
      button.setAttribute('aria-label', `${merchantLabel(point.records[0]!)}，${point.records.length} 条异常`);
      ready.marker(point.position, button, [-20, -20], async () => {
        focusedRecord.value = undefined;
        selectedPoint.value = point.records;
        await revealMapPopup();
      });
    }
    if (focusedRecord.value?.position) ready.locate(18, focusedRecord.value.position);
    else if (groups.length > 1) ready.fit();
    observer = new ResizeObserver(() => ready.resize());
    observer.observe(element);
    map.value = ready;
  } catch (cause) {
    instance?.destroy();
    instance = undefined;
    if (!cancelled) mapError.value = cause instanceof Error ? cause.message : '地图加载失败。';
  } finally {
    if (!cancelled) mapLoading.value = false;
  }
}, { flush: 'post' });
</script>

<template>
  <div class="gi_page page-content tag-anomalies">
    <PageHeader title="标签异常记录" class="anomaly-page-header" :class="{ 'title-with-tabs': app.tab }">
      <p class="field-tip">现场找打叉的标签或桶，损坏更换，缺少补打。</p>
    </PageHeader>

    <section class="panel anomaly-panel" aria-label="标签异常记录查询">
      <div class="anomaly-toolbar">
        <div class="anomaly-filter">
          <span>车牌号</span>
          <a-select v-model="plate" :options="plateOptions" aria-label="车牌号" />
        </div>
        <div class="anomaly-filter">
          <span>收运日期</span>
          <a-date-picker v-model="date" v-model:popup-visible="calendarOpen" value-format="YYYY-MM-DD"
            :allow-clear="false" :disabled-date="disabledOnlineDate" aria-label="收运日期"
            :position="compactCalendar ? 'br' : 'bl'"
            :trigger-props="compactCalendar ? { contentClass: 'tag-anomaly-calendar' } : undefined">
            <template v-if="compactCalendar" #default>
              <a-button class="anomaly-date-trigger" :aria-label="`收运日期，当前 ${date}`" :aria-expanded="calendarOpen">
                <span>{{ date }}</span>
                <IconCalendar aria-hidden="true" />
              </a-button>
            </template>
          </a-date-picker>
        </div>
        <a-radio-group v-model="mode" class="anomaly-mode" type="button" aria-label="查看模式">
          <a-radio value="list">列表</a-radio>
          <a-radio value="map">地图</a-radio>
        </a-radio-group>
      </div>

      <div v-if="loading" class="anomaly-feedback" role="status"><a-spin /> 正在读取收运明细</div>
      <a-alert v-else-if="error" type="error">
        {{ error }} <a-button size="small" @click="reload++">重试</a-button>
      </a-alert>
      <a-empty v-else-if="!rows.length" description="所选车牌和日期暂无收运明细" />
      <a-empty v-else-if="!anomalies.length" description="所选车辆和日期没有标签异常记录" />

      <template v-else-if="mode === 'list'">
        <div class="anomaly-list-heading" aria-hidden="true">
          <span>商户名称</span><span>收运时间</span><span>RFID</span><span>定位</span>
        </div>
        <ul class="anomaly-list" aria-label="全零 RFID 收运记录">
          <li v-for="row in anomalies" :key="row.id" class="anomaly-row">
            <span class="record-name">{{ merchantLabel(row) }}</span>
            <div class="record-time">
              <span class="desktop-detail">{{ row.createTime === '—' ? '未记录' : row.createTime }}</span>
              <span class="mobile-detail" aria-label="收运时间">{{ mobileTime(row.createTime) }}</span>
            </div>
            <div class="desktop-detail"><code>{{ row.rfid }}</code></div>
            <div class="record-location">
              <a-button v-if="row.position" size="small" type="text" @click="showRecord(row)">
                <template #icon><IconLocation /></template>定位
              </a-button>
              <span v-else class="cell-note">无法定位</span>
            </div>
          </li>
        </ul>
      </template>

      <a-empty v-else-if="!points.length" class="no-map-points">
        <p>这批异常记录暂无法定位</p>
        <a-button @click="mode = 'list'">返回列表</a-button>
      </a-empty>
      <template v-else>
        <div class="map-toolbar">
          <a-button size="small" :disabled="!map" @click="points.length === 1 ? map?.locate(17, points[0]!.position) : map?.fit()">查看全部点位</a-button>
        </div>
        <div class="map-frame">
          <div ref="mapElement" class="anomaly-map" role="region" aria-label="标签异常收运点位地图" />
          <aside v-if="selectedPoint.length" ref="mapPopup" class="map-popup" aria-label="所选点位详情">
            <ul class="map-records" aria-live="polite">
              <li v-for="row in selectedPoint" :key="row.id" :class="{ 'focused-record': row === focusedRecord }">
                <span class="record-name">{{ merchantLabel(row) }}</span>
                <span v-if="row.createTime !== '—'" class="desktop-detail">{{ row.createTime }}</span>
                <span class="mobile-detail" aria-label="收运时间">{{ mobileTime(row.createTime) }}</span>
              </li>
            </ul>
            <a-button class="map-popup-close" type="text" aria-label="关闭点位详情" @click="closeMapPopup">
              <template #icon><IconClose /></template>
            </a-button>
            <div v-if="navigationLinks" class="map-popup-actions">
              <a-button type="primary" size="small" :href="navigationLinks.app" target="_blank" rel="noopener noreferrer">
                <template #icon><IconSend /></template>导航
              </a-button>
              <a-button type="text" size="small" :href="navigationLinks.web" target="_blank" rel="noopener noreferrer"
                aria-label="用高德网页版查看路线">网页版</a-button>
            </div>
          </aside>
          <div v-if="mapLoading || mapError" class="anomaly-feedback map-feedback" role="status">
            <template v-if="mapLoading"><a-spin /> 正在加载地图</template>
            <template v-else>
              <span>{{ mapError }}</span>
              <a-button size="small" @click="retryMap++">重试</a-button>
              <a-button size="small" @click="mode = 'list'">返回列表</a-button>
            </template>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.tag-anomalies { width: 100%; min-width: 0; }
.anomaly-page-header { justify-content: flex-start; align-items: baseline; }
.anomaly-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-width: 0; }
.anomaly-toolbar, .map-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.anomaly-filter {
  display: grid;
  grid-template-columns: max-content 150px;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--color-text-2);
}
.anomaly-filter :deep(.arco-picker),
.anomaly-filter :deep(.arco-select-view) { width: 100%; min-width: 0; }
.anomaly-filter :deep(.arco-picker input) { min-width: 0; }
.anomaly-date-trigger {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  min-width: 0;
  min-height: 40px;
  padding-inline: 8px;
  white-space: nowrap;
}
:global(.tag-anomaly-calendar .arco-panel-date-inner) { width: min(265px, calc(100vw - 24px)); }
:global(.tag-anomaly-calendar .arco-picker-header) { padding: 6px 12px; }
:global(.tag-anomaly-calendar .arco-picker-week-list) { padding: 4px 12px 0; }
:global(.tag-anomaly-calendar .arco-picker-body) { padding-inline: 12px; padding-bottom: 8px; }
.anomaly-mode { margin-left: auto; }
.anomaly-toolbar :deep(.arco-radio-button) { white-space: nowrap; }
.field-tip { margin: 0; color: var(--color-text-2); font-size: 13px; }
.anomaly-list, .map-records { margin: 0; padding: 0; list-style: none; }
.anomaly-list-heading, .anomaly-row {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, .9fr) minmax(0, 1.1fr) minmax(0, 1.2fr);
  gap: 12px;
  padding: 10px 12px;
  overflow-wrap: anywhere;
}
.anomaly-list-heading { background: var(--color-fill-2); color: var(--color-text-1); font-weight: 600; margin-bottom: -14px; }
.anomaly-row { align-items: start; border-bottom: 1px solid var(--color-border-2); }
.cell-note { color: var(--color-text-2); }
.anomaly-row code { color: rgb(var(--danger-6)); }
.anomaly-row :deep(.arco-btn-text) { padding-inline: 0; min-height: 34px; }
.mobile-detail { display: none; }
.no-map-points p { margin: 0 0 12px; }
.anomaly-feedback { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; padding: 24px 12px; text-align: center; }
.map-toolbar { justify-content: flex-end; }
.map-frame { position: relative; isolation: isolate; overflow: hidden; border-radius: 4px; background: var(--color-fill-2); }
.anomaly-map { position: relative; z-index: 0; height: clamp(300px, 52vh, 560px); }
.map-feedback { position: absolute; inset: 0; background: var(--color-bg-2); z-index: 10; align-content: center; }
.map-popup {
  position: absolute;
  z-index: 1;
  top: 10px;
  right: 10px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 40px;
  grid-template-rows: minmax(0, 1fr) auto;
  align-items: start;
  max-width: min(360px, calc(100% - 20px));
  max-height: 50%;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  background: var(--color-bg-2);
  box-shadow: 0 2px 8px #0003;
  scroll-margin-block: 12px;
}
.map-popup-close { width: 40px; height: 40px; }
.map-popup-actions {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 8px 12px;
}
.map-records { min-height: 0; max-height: 100%; overflow-y: auto; overscroll-behavior: contain; }
.map-records li { display: grid; gap: 4px; padding: 10px 0 10px 12px; overflow-wrap: anywhere; }
.map-records li + li { border-top: 1px solid var(--color-border-2); }
.map-records .focused-record { box-shadow: inset 2px 0 rgb(var(--danger-6)); }
:global(.tag-anomaly-marker) {
  display: grid;
  place-content: center;
  min-width: 40px;
  height: 40px;
  padding: 0 5px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: rgb(var(--danger-6));
  color: #fff;
  box-shadow: 0 2px 6px #0005;
  font-weight: 600;
  cursor: pointer;
}
@media (max-width: 767px) {
  .tag-anomalies { gap: 8px; }
  .anomaly-page-header { align-items: flex-start; gap: 6px; padding: 10px 12px; }
  .title-with-tabs :deep(h2) { display: none; }
  .anomaly-panel { gap: 10px; padding: 12px; }
  .anomaly-toolbar { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); }
  .anomaly-filter { grid-template-columns: max-content minmax(0, 1fr); gap: 6px; font-size: 13px; }
  .anomaly-filter :deep(.arco-picker),
  .anomaly-filter :deep(.arco-select-view) { padding-inline: 7px; }
  .anomaly-toolbar :deep(.arco-select-view),
  .anomaly-toolbar :deep(.arco-picker),
  .anomaly-panel :deep(.arco-btn) { min-height: 40px; }
  .anomaly-mode { display: flex; grid-column: 1 / -1; width: 100%; margin: 0; }
  .anomaly-toolbar :deep(.arco-radio-button) { display: block; flex: 1; min-width: 0; text-align: center; }
  .anomaly-toolbar :deep(.arco-radio-button-content) { display: grid; place-items: center; min-height: 40px; }
  .anomaly-list-heading, .desktop-detail { display: none; }
  .mobile-detail:not(:empty) { display: block; }
  .anomaly-row {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 12px;
    row-gap: 0;
    padding: 10px 0 4px;
  }
  .anomaly-row:first-child { border-top: 1px solid var(--color-border-2); }
  .record-name { grid-column: 1 / -1; color: var(--color-text-1); font-size: 15px; }
  .record-time, .record-location { color: var(--color-text-2); font-size: 13px; }
  .record-time { font-variant-numeric: tabular-nums; }
  .record-location { justify-self: end; }
  .record-location :deep(.arco-btn) { padding-inline: 6px; }
}
@media (max-width: 420px) {
  .anomaly-toolbar { grid-template-columns: minmax(0, 1fr); }
  .anomaly-filter { grid-template-columns: 4em minmax(0, 1fr); }
}
</style>
