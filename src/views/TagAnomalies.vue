<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import { IconLocation } from '@arco-design/web-vue/es/icon';
import PageHeader from '../components/PageHeader.vue';
import { collectionVehicles } from '../mock/collection-vehicles';
import { collectionApi, collectionAuth } from '../utils/collection-auth';
import type { CollectionRecord } from '../utils/collection-import';
import { createCollectionMap, type CollectionMap } from '../utils/collection-map';
import { COLLECTION_MIN_DATE, collectionToday, loadCollectionDetailRecords } from '../utils/collection-online';

defineOptions({ name: 'WenjiangTagAnomalies' });

const plateOptions = collectionVehicles.map(vehicle => vehicle.label);
const plate = ref(plateOptions[0]!);
const date = ref(collectionToday(new Date(Date.now() - 86400000)));
const mode = ref<'list' | 'map'>('list');
const rows = shallowRef<CollectionRecord[]>([]);
const loading = ref(false);
const error = ref('');
const reload = ref(0);
const mapElement = ref<HTMLElement>();
const mapRecords = ref<HTMLElement>();
const map = shallowRef<CollectionMap>();
const mapLoading = ref(false);
const mapError = ref('');
const retryMap = ref(0);
const active = ref(true);
let recordsController: AbortController | undefined;
const selectedPoint = shallowRef<CollectionRecord[]>([]);
const focusedRecord = shallowRef<CollectionRecord>();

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
  error.value = '';
  loading.value = true;
  try {
    const vehicle = collectionVehicles.find(item => item.label === plateNumber);
    if (!vehicle) throw new Error('请选择有效车辆。');
    const records = await loadCollectionDetailRecords(collectionApi, vehicle, day, controller.signal, () => collectionAuth.token);
    if (!controller.signal.aborted) rows.value = records;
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
  await nextTick();
  mapElement.value?.scrollIntoView({ block: 'nearest' });
}

function merchantLabel(row: CollectionRecord) {
  return row.merchantName === '—' ? '未记录商户' : row.merchantName;
}

function positionText(position: [number, number]) {
  return position.map(value => value.toFixed(6)).join(', ');
}

async function copyPosition(position: [number, number]) {
  try {
    await navigator.clipboard.writeText(positionText(position));
    Message.success('已复制坐标（GCJ-02）');
  } catch {
    Message.warning('复制失败，请长按坐标手动复制');
  }
}

onActivated(() => { active.value = true; });
onDeactivated(() => {
  active.value = false;
  recordsController?.abort();
  rows.value = [];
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
        await nextTick();
        mapRecords.value?.scrollIntoView({ block: 'nearest' });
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
    <PageHeader title="标签异常记录" />

    <section class="panel anomaly-panel" aria-label="标签异常记录查询">
      <div class="anomaly-toolbar">
        <div class="anomaly-filter">
          <span>车牌号</span>
          <a-select v-model="plate" :options="plateOptions" aria-label="车牌号" />
        </div>
        <div class="anomaly-filter">
          <span>收运日期</span>
          <a-date-picker v-model="date" value-format="YYYY-MM-DD"
            :allow-clear="false" :disabled-date="disabledOnlineDate" aria-label="收运日期" />
        </div>
        <a-radio-group v-model="mode" type="button" aria-label="查看模式">
          <a-radio value="list">列表模式</a-radio>
          <a-radio value="map">地图模式</a-radio>
        </a-radio-group>
      </div>

      <a-alert type="warning" class="field-tip">
        标签未识别时，司机会用油漆笔在标签上打叉。到场找带叉的标签，损坏则更换，确认缺失后补装。
      </a-alert>

      <div v-if="loading" class="anomaly-feedback" role="status"><a-spin /> 正在读取收运明细</div>
      <a-alert v-else-if="error" type="error">
        {{ error }} <a-button size="small" @click="reload++">重试</a-button>
      </a-alert>
      <a-empty v-else-if="!rows.length" description="所选车牌和日期暂无收运明细" />
      <a-empty v-else-if="!anomalies.length" description="所选车辆和日期没有标签异常记录" />

      <template v-else-if="mode === 'list'">
        <div class="anomaly-list-heading" aria-hidden="true">
          <span>商户 / 收集点</span><span>收运时间</span><span>RFID</span><span>收运坐标（GCJ-02）</span>
        </div>
        <ul class="anomaly-list" aria-label="全零 RFID 收运记录">
          <li v-for="row in anomalies" :key="row.id" class="anomaly-row">
            <div>
              <strong>{{ merchantLabel(row) }}</strong>
              <span v-if="row.collectionPoint !== '—'" class="cell-note">{{ row.collectionPoint }}</span>
            </div>
            <div><span class="mobile-label">收运时间</span>{{ row.createTime === '—' ? '未记录' : row.createTime }}</div>
            <div><span class="mobile-label">RFID</span><code>{{ row.rfid }}</code></div>
            <div>
              <template v-if="row.position">
                <span class="mobile-label">收运坐标（GCJ-02）</span>
                <span class="coordinate">{{ positionText(row.position) }}</span>
                <a-button size="small" type="text" @click="showRecord(row)">
                  <template #icon><IconLocation /></template>地图定位
                </a-button>
              </template>
              <span v-else class="cell-note">无收运坐标</span>
            </div>
          </li>
        </ul>
      </template>

      <a-empty v-else-if="!points.length" class="no-map-coordinates">
        <p>这批异常记录缺少收运坐标</p>
        <a-button @click="mode = 'list'">返回列表</a-button>
      </a-empty>
      <template v-else>
        <div class="map-toolbar">
          <span>点击红色点位查看记录，数字为同坐标的异常条数。</span>
          <a-button size="small" :disabled="!map" @click="points.length === 1 ? map?.locate(17, points[0]!.position) : map?.fit()">查看全部点位</a-button>
        </div>
        <div class="map-frame">
          <div ref="mapElement" class="anomaly-map" role="region" aria-label="标签异常收运点位地图" />
          <div v-if="mapLoading || mapError" class="anomaly-feedback map-feedback" role="status">
            <template v-if="mapLoading"><a-spin /> 正在加载地图</template>
            <template v-else>
              <span>{{ mapError }}</span>
              <a-button size="small" @click="retryMap++">重试</a-button>
              <a-button size="small" @click="mode = 'list'">返回列表</a-button>
            </template>
          </div>
        </div>
        <ul v-if="selectedPoint.length" ref="mapRecords" class="map-records" aria-label="所选点位的异常记录" aria-live="polite">
          <li v-for="row in selectedPoint" :key="row.id" :class="{ 'focused-record': row === focusedRecord }">
            <strong>{{ merchantLabel(row) }}</strong>
            <span v-if="row.collectionPoint !== '—'">{{ row.collectionPoint }}</span>
            <span v-if="row.createTime !== '—'">{{ row.createTime }}</span>
            <div v-if="row.position" class="map-coordinate">
              <span class="coordinate">{{ positionText(row.position) }}（GCJ-02）</span>
              <a-button size="small" @click="copyPosition(row.position)">复制坐标</a-button>
            </div>
          </li>
        </ul>
      </template>
    </section>
  </div>
</template>

<style scoped>
.anomaly-panel { display: grid; gap: 14px; min-width: 0; }
.anomaly-toolbar, .map-toolbar, .map-coordinate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.anomaly-filter { display: grid; gap: 4px; min-width: 150px; color: var(--color-text-2); }
.anomaly-filter :deep(.arco-picker) { width: 100%; }
.anomaly-toolbar :deep(.arco-radio-group) { margin-left: auto; align-self: end; }
.map-toolbar { color: var(--color-text-2); }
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
.anomaly-row strong, .cell-note, .coordinate { display: block; }
.cell-note { color: var(--color-text-2); }
.anomaly-row code { color: rgb(var(--danger-6)); }
.anomaly-row :deep(.arco-btn-text) { padding-inline: 0; min-height: 34px; }
.mobile-label { display: none; }
.no-map-coordinates p { margin: 0 0 12px; }
.anomaly-feedback { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; padding: 24px 12px; text-align: center; }
.map-toolbar { justify-content: space-between; }
.map-frame { position: relative; overflow: hidden; border-radius: 4px; background: var(--color-fill-2); }
.anomaly-map { height: clamp(300px, 52vh, 560px); }
.map-feedback { position: absolute; inset: 0; background: var(--color-bg-2); z-index: 10; align-content: center; }
.map-records { display: grid; gap: 8px; }
.map-records li { display: grid; gap: 4px; padding: 12px; border: 1px solid var(--color-border-2); border-radius: 4px; overflow-wrap: anywhere; }
.map-records .focused-record { border-color: rgb(var(--danger-6)); }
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
  .anomaly-toolbar { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .anomaly-filter { min-width: 0; }
  .anomaly-toolbar :deep(.arco-select-view),
  .anomaly-toolbar :deep(.arco-picker),
  .anomaly-toolbar :deep(.arco-radio-button-content),
  .anomaly-panel :deep(.arco-btn) { min-height: 40px; }
  .anomaly-toolbar :deep(.arco-radio-group) { display: flex; grid-column: 1 / -1; margin: 0; }
  .anomaly-toolbar :deep(.arco-radio-button) { flex: 1; text-align: center; }
  .anomaly-list-heading { display: none; }
  .anomaly-list { display: grid; gap: 8px; }
  .anomaly-row { grid-template-columns: minmax(0, 1fr); gap: 4px; border: 1px solid var(--color-border-2); border-radius: 4px; }
  .anomaly-row strong { font-size: 15px; }
  .mobile-label { display: inline-block; margin-right: 8px; color: var(--color-text-2); }
}
</style>
