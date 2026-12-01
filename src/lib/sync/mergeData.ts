import { omitDeviceSettings } from '@/lib/settings/deviceSettings';
import { normalizeCoffeeBean } from '@/lib/utils/coffeeBeanUtils';

type Data = Record<string, unknown>;
export interface SyncDocument {
  data: Data;
  [key: string]: unknown;
}

function isObject(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Compare parsed sync data without serializing inline images again. */
export function syncDataEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => syncDataEqual(value, right[index]))
    );
  }
  if (!isObject(left) || !isObject(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      key => Object.hasOwn(right, key) && syncDataEqual(left[key], right[key])
    )
  );
}

const recordCollections = new Set([
  'coffeeBeans',
  'brewingNotes',
  'customEquipments',
  'grinders',
]);

function records(value: unknown, path: string): Map<string, Data> {
  if (value === undefined) return new Map();
  if (!Array.isArray(value))
    throw new Error(`${path} 不是记录列表，已停止同步`);
  const result = new Map<string, Data>();
  for (const item of value) {
    if (
      !isObject(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      result.has(item.id)
    ) {
      throw new Error(`${path} 存在缺失或重复的记录 ID，已停止同步`);
    }
    result.set(item.id, item);
  }
  return result;
}

function canonicalizeCoffeeBeanForSync(bean: Data): Data {
  const normalized = normalizeCoffeeBean(bean, {
    ensureFlavorArray: true,
  }) as Data;
  let result = normalized;
  for (const key of ['roaster', 'image', 'backImage'] as const) {
    if (!Object.hasOwn(result, key)) continue;
    const value = result[key];
    if (value === undefined || value === null || value === '') {
      if (result === bean) result = { ...result };
      delete result[key];
    }
  }
  return result;
}

function canonicalizeBrewingNoteForSync(note: Data): Data {
  let result = note;
  if (result.rating == null) {
    result = { ...result, rating: 0 };
  }
  if (
    Object.hasOwn(result, 'image') &&
    (result.image === undefined || result.image === null || result.image === '')
  ) {
    if (result === note) result = { ...result };
    delete result.image;
  }
  if (
    Object.hasOwn(result, 'images') &&
    (result.images === undefined ||
      result.images === null ||
      (Array.isArray(result.images) && result.images.length === 0))
  ) {
    if (result === note) result = { ...result };
    delete result.images;
  }
  return result;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every(item => typeof item === 'string')
  );
}

function isCustomPresetListPath(path: string): boolean {
  return (
    /^brewGuideSettings\.customPresets\.[^.]+$/.test(path) ||
    /^customPresets\.[^.]+$/.test(path)
  );
}

function mergeStringSet(
  hasBase: boolean,
  before: readonly string[] | undefined,
  left: readonly string[],
  right: readonly string[]
): string[] {
  if (!hasBase) {
    return [...new Set([...left, ...right])];
  }
  const beforeSet = new Set(before ?? []);
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    if (seen.has(value)) return;
    seen.add(value);
    result.push(value);
  };
  for (const value of left) {
    if (rightSet.has(value) || !beforeSet.has(value)) {
      push(value);
    }
  }
  for (const value of right) {
    if (!leftSet.has(value) && !beforeSet.has(value)) {
      push(value);
    }
  }
  return result;
}

export function parseSyncDocument(content: string): SyncDocument {
  const document: unknown = JSON.parse(content);
  if (!isObject(document) || !isObject(document.data)) {
    throw new Error('同步文件格式无效，缺少 data 对象');
  }
  const data = { ...document.data };
  // 提醒开关和日程随本机保存，忽略旧云端文件中的副本。
  delete data.backupReminderSettings;
  for (const key of ['customMethodsByEquipment', 'customPresets']) {
    if (data[key] === undefined) data[key] = {};
    if (!isObject(data[key])) throw new Error(`${key} 格式无效`);
  }
  // 连接凭据与设备设置不参与合并，也不能被另一台设备覆盖。
  if (isObject(data.brewGuideSettings)) {
    const settings = omitDeviceSettings(data.brewGuideSettings);
    data.brewGuideSettings = settings;
  }
  for (const key of recordCollections) {
    if (data[key] === undefined)
      throw new Error(`同步文件缺少 ${key}，请先用当前版本重新上传完整备份`);
    records(data[key], key);
  }
  // 与导入/原生存储归一化保持一致，避免跨端导入后因空字段差异触发假冲突。
  data.coffeeBeans = (data.coffeeBeans as Data[]).map(
    canonicalizeCoffeeBeanForSync
  );
  data.brewingNotes = (data.brewingNotes as Data[]).map(
    canonicalizeBrewingNoteForSync
  );
  if (data.customMethodsByEquipment !== undefined) {
    if (!isObject(data.customMethodsByEquipment))
      throw new Error('自定义方案格式无效');
    for (const [key, value] of Object.entries(data.customMethodsByEquipment)) {
      records(value, `customMethodsByEquipment.${key}`);
    }
  }
  // 烘焙商配置已包含在设置中，避免旧兼容副本覆盖合并结果。
  if (
    isObject(data.brewGuideSettings) &&
    data.brewGuideSettings.roasterConfigs !== undefined
  ) {
    delete data.roasterConfigs;
  }
  // 自定义预设已包含在设置中，避免与顶层旧兼容副本重复参与合并或彼此冲突。
  if (isObject(data.brewGuideSettings)) {
    const settings = data.brewGuideSettings;
    if (
      settings.customPresets === undefined &&
      isObject(data.customPresets) &&
      Object.keys(data.customPresets).length > 0
    ) {
      settings.customPresets = data.customPresets;
    }
    delete data.customPresets;
  }
  return { ...document, data } as SyncDocument;
}

/** 三方合并：记录内部保持原子性，设置按字段合并。 */
export function mergeSyncData(
  base: Data | undefined,
  local: Data,
  remote: Data
) {
  const conflicts: string[] = [];
  const merge = (
    before: unknown,
    left: unknown,
    right: unknown,
    path: string,
    collection = false
  ): unknown => {
    if (syncDataEqual(left, right)) return left;
    if (base && syncDataEqual(left, before)) return right;
    if (base && syncDataEqual(right, before)) return left;

    if (collection) {
      const b = records(before, path),
        l = records(left, path),
        r = records(right, path);
      return [...new Set([...l.keys(), ...r.keys(), ...b.keys()])].flatMap(
        id => {
          const value = merge(
            b.get(id),
            l.get(id),
            r.get(id),
            `${path}[${id}]`
          );
          return value === undefined ? [] : [value];
        }
      );
    }
    if (!base && left === undefined) return right;
    if (!base && right === undefined) return left;
    if (
      isCustomPresetListPath(path) &&
      isStringArray(left) &&
      isStringArray(right) &&
      (before === undefined || isStringArray(before))
    ) {
      return mergeStringSet(Boolean(base), before, left, right);
    }
    // 不拆开同一条记录，以免把两个独立修改拼成未经用户确认的状态。
    if (
      !path.includes('[') &&
      isObject(left) &&
      isObject(right) &&
      (before === undefined || isObject(before))
    ) {
      const b = isObject(before) ? before : {};
      return Object.fromEntries(
        [
          ...new Set([
            ...Object.keys(b),
            ...Object.keys(left),
            ...Object.keys(right),
          ]),
        ].flatMap(key => {
          const value = merge(
            b[key],
            left[key],
            right[key],
            path ? `${path}.${key}` : key,
            path === 'customMethodsByEquipment' ||
              (path === '' && recordCollections.has(key))
          );
          return value === undefined ? [] : [[key, value]];
        })
      );
    }
    conflicts.push(path);
    return left;
  };
  return { data: merge(base, local, remote, '') as Data, conflicts };
}
