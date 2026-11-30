import { METHOD_RECOGNITION_PROMPT } from '../../src/lib/constants/methodRecognitionPrompt.js';
import {
  BEAN_RECOGNITION_PROMPT,
  buildBeanImportFieldRules,
} from '../../src/lib/constants/beanImportRules.js';
import { normalizeRecognitionErrorMessage } from '../../src/lib/api/shared/recognitionErrors.js';

import { readRecognitionImageFile } from '../../src/lib/api/shared/recognitionUpload.js';

export { normalizeRecognitionErrorMessage };

const API_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-Requested-With',
];

const API_ALLOWED_METHODS = ['GET', 'POST', 'OPTIONS'];

const FIRST_PARTY_APP_ORIGINS = [
  'https://app',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
];

const QINIU_CHAT_COMPLETIONS = 'https://api.qnaigc.com/v1/chat/completions';
const YEARLY_REPORT_MODEL = 'deepseek/deepseek-v4-flash-20260731';

const MODEL_REQUEST_TIMEOUT_MS = 105000;
const DEFAULT_VISION_RECOGNITION_MODEL = 'doubao-seed-2.0-mini';
const BEAN_RECOGNITION_MAX_TOKENS = 1200;

const BEAN_COMPONENT_FIELD_DEFINITIONS = [
  ['origin', '产地'],
  ['country', '产国'],
  ['region', '产区'],
  ['estate', '庄园'],
  ['processingStation', '处理站'],
  ['altitude', '海拔'],
  ['process', '处理法'],
  ['batch', '批次'],
  ['variety', '品种'],
];
const BEAN_COMPONENT_FIELD_IDS = BEAN_COMPONENT_FIELD_DEFINITIONS.map(
  ([id]) => id
);
const DEFAULT_BEAN_FIELD_CONFIG = {
  version: 1,
  fields: BEAN_COMPONENT_FIELD_IDS.map((id, index) => ({
    id,
    enabled: ['origin', 'process', 'variety'].includes(id),
    order: index,
  })),
};

function normalizeBeanFieldConfig(rawConfig) {
  if (!rawConfig || !Array.isArray(rawConfig.fields)) {
    return DEFAULT_BEAN_FIELD_CONFIG;
  }
  const configured = new Map(
    rawConfig.fields
      .filter(field => BEAN_COMPONENT_FIELD_IDS.includes(field?.id))
      .map(field => [field.id, field.enabled !== false])
  );
  if (configured.size === 0) return DEFAULT_BEAN_FIELD_CONFIG;

  return {
    version: 1,
    fields: BEAN_COMPONENT_FIELD_IDS.map((id, index) => ({
      id,
      enabled: configured.get(id) ?? false,
      order: rawConfig.fields.find(field => field?.id === id)?.order ?? index,
    })).sort((left, right) => left.order - right.order),
  };
}

function buildBeanRecognitionPrompt(fieldConfig) {
  const config = normalizeBeanFieldConfig(fieldConfig);
  const enabledFields = config.fields
    .filter(field => field.enabled)
    .map(field => field.id);
  return `${BEAN_RECOGNITION_PROMPT}\n\n${buildBeanImportFieldRules(
    BEAN_COMPONENT_FIELD_DEFINITIONS.map(([id, label]) => ({ id, label })),
    enabledFields
  )}`;
}

const YEARLY_REPORT_PROMPT = `你是一位专业的咖啡品鉴师和文案作家。请根据用户一年的咖啡消费数据，撰写一份温暖、有趣、个性化的年度咖啡报告。

## 写作风格
- 温暖亲切，像老朋友聊天
- 适度幽默，有咖啡文化底蕴
- 数据与故事结合
- 简洁有力，每段不超过两句话

## 输出格式
直接输出5-7个自然段落，每段之间用空行分隔。不要使用任何标题、标签、编号或特殊格式。

## 内容要点（按顺序，自然融入段落中）
1. 开场问候，提及用户名和年份
2. 年度亮点数据（豆子数量、总重量等）
3. 最爱的烘焙商或产地
4. 口味偏好画像（处理法、品种等）
5. 冲煮习惯（时间、器具等）
6. 一个有趣的发现或计算
7. 结语祝福，期待新一年

## 注意事项
1. 必须使用提供的真实数据，不要编造
2. 如果某项数据为0或缺失，自然跳过不提
3. 保持积极温暖的语调
4. 纯文本输出，不要 JSON、不要 markdown`;

const runtimeConfigCache = {
  allowedOriginsRaw: null,
  allowedOriginsParsed: { allowAll: true, list: [] },
};

function getAllowedOriginsConfig(env) {
  const value = (env?.ALLOWED_ORIGINS || '').trim();
  if (runtimeConfigCache.allowedOriginsRaw === value) {
    return runtimeConfigCache.allowedOriginsParsed;
  }

  let parsed;
  if (!value || value === '*') {
    parsed = { allowAll: true, list: [] };
  } else {
    parsed = {
      allowAll: false,
      list: Array.from(
        new Set([
          ...value
            .split(',')
            .map(item => item.trim())
            .filter(Boolean),
          ...FIRST_PARTY_APP_ORIGINS,
        ])
      ),
    };
  }

  runtimeConfigCache.allowedOriginsRaw = value;
  runtimeConfigCache.allowedOriginsParsed = parsed;
  return parsed;
}

function getQiniuApiKey(env) {
  const key = (env?.QINIU_API_KEY || '').trim();
  return key || null;
}

function isOriginAllowed(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const config = getAllowedOriginsConfig(env);
  if (config.allowAll) return true;
  return config.list.includes(origin);
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const config = getAllowedOriginsConfig(env);
  const headers = new Headers({
    'Access-Control-Allow-Methods': API_ALLOWED_METHODS.join(', '),
    'Access-Control-Allow-Headers': API_ALLOWED_HEADERS.join(', '),
    'Access-Control-Max-Age': '86400',
  });

  if (config.allowAll) {
    headers.set('Access-Control-Allow-Origin', '*');
  } else if (origin && config.list.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
  }

  return headers;
}

function withCors(request, env, response) {
  const headers = new Headers(response.headers || {});
  const corsHeaders = buildCorsHeaders(request, env);
  corsHeaders.forEach((value, key) => {
    headers.set(key, value);
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(request, env, data, status = 200) {
  return withCors(
    request,
    env,
    new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
    })
  );
}

function errorResponse(request, env, message, status = 500, extra = {}) {
  return jsonResponse(request, env, { error: message, ...extra }, status);
}

function noContentResponse(request, env) {
  return withCors(request, env, new Response(null, { status: 204 }));
}

function stripCodeFence(content) {
  const text = (content || '').trim();
  if (text.startsWith('```json')) {
    return text.replace(/^```json\s*/i, '').replace(/\s*```$/, '');
  }
  if (text.startsWith('```')) {
    return text.replace(/^```\s*/i, '').replace(/\s*```$/, '');
  }
  return text;
}

function timeoutSignal(timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

async function callModelJSON({
  url,
  apiKey,
  payload,
  timeoutMs = MODEL_REQUEST_TIMEOUT_MS,
}) {
  const { signal, clear } = timeoutSignal(timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });

    const bodyText = await response.text();
    let bodyJson = null;
    try {
      bodyJson = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      bodyJson = null;
    }

    if (!response.ok) {
      throw new Error(
        bodyJson?.error?.message ||
          bodyJson?.message ||
          `上游请求失败: ${response.status}`
      );
    }

    return bodyJson;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('模型服务响应超时，请稍后重试');
    }
    throw error;
  } finally {
    clear();
  }
}

function extractAssistantText(result) {
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(item => (typeof item?.text === 'string' ? item.text : ''))
      .join('');
  }
  return '';
}

function parseBeanResponse(aiText, fieldConfig = DEFAULT_BEAN_FIELD_CONFIG) {
  const payload = stripCodeFence(aiText);
  let beanData = JSON.parse(payload);
  const normalizedFieldConfig = normalizeBeanFieldConfig(fieldConfig);
  const enabledComponentKeys = new Set(
    normalizedFieldConfig.fields
      .filter(field => field.enabled)
      .map(field => field.id)
  );

  if (beanData && typeof beanData === 'object' && !Array.isArray(beanData)) {
    const possibleKeys = ['单豆', '多豆', '咖啡豆', 'beans', 'data'];
    for (const key of possibleKeys) {
      if (beanData[key]) {
        beanData = beanData[key];
        break;
      }
    }
  }

  const isValidDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  };

  const normalizeBean = bean => {
    const allowedBeanKeys = new Set([
      'name',
      'roaster',
      'capacity',
      'remaining',
      'price',
      'roastDate',
      'roastLevel',
      'beanType',
      'flavor',
      'startDay',
      'endDay',
      'blendComponents',
      'blenderComponents',
      'blend_components',
      'components',
      'notes',
    ]);
    const allowedComponentKeys = new Set([
      ...BEAN_COMPONENT_FIELD_IDS,
      'percentage',
    ]);
    const processPattern = /水洗|日晒|蜜处理|厌氧|发酵|湿刨|半水洗|自然/;

    const cleanValue = (value, allowedKeys = null) => {
      if (value === null || value === undefined) return undefined;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed || undefined;
      }
      if (Array.isArray(value)) {
        const items = value
          .map(item => cleanValue(item))
          .filter(item => item !== undefined);
        return items.length > 0 ? items : undefined;
      }
      if (!value || typeof value !== 'object') return value;
      Object.keys(value).forEach(key => {
        if (allowedKeys && !allowedKeys.has(key)) {
          delete value[key];
          return;
        }
        const cleaned = cleanValue(value[key]);
        if (cleaned === undefined) {
          delete value[key];
        } else {
          value[key] = cleaned;
        }
      });
      return value;
    };

    const normalizeNote = note => {
      if (Array.isArray(note)) {
        return note
          .map(item => String(item).trim())
          .filter(Boolean)
          .join(' / ');
      }
      return note;
    };

    const normalizeAltitudeNote = note => {
      if (typeof note !== 'string') return note;
      return note
        .replace(/等级\s*[:：]?\s*G1/gi, 'G1')
        .replace(/生豆商\s*[:：]?\s*/g, '生豆商：')
        .replace(
          /(?:海拔\s*[:：]?\s*)?(\d{3,4})(?:\s*[-–—]\s*(\d{3,4}))?\s*M\.?A\.?S\.?L\.?/gi,
          (_match, lower, upper) => `海拔 ${lower}${upper ? `-${upper}` : ''}m`
        )
        .replace(/海拔\s*海拔\s*/g, '海拔 ')
        .trim();
    };

    const normalizeLocationText = value => {
      if (typeof value !== 'string') return value;
      return value
        .replace(/\bETHIOPIA\b/gi, '埃塞俄比亚')
        .replace(/\bBONA STATION\b/gi, '博纳')
        .replace(/\s+/g, ' ')
        .trim();
    };

    const normalizeFlatComponents = components => {
      if (!Array.isArray(components) || components.length === 0) {
        return components;
      }
      if (components.every(item => item && typeof item === 'object')) {
        return components.map(component =>
          cleanValue(component, allowedComponentKeys)
        );
      }
      const values = components
        .filter(item => typeof item === 'string')
        .map(item => item.trim())
        .filter(item => item && item !== 'origin' && item !== 'process');

      if (values.length === 0) return undefined;

      const midpoint = values.length / 2;
      if (
        values.length % 2 === 0 &&
        values.slice(0, midpoint).every(item => !processPattern.test(item)) &&
        values.slice(midpoint).every(item => processPattern.test(item))
      ) {
        return values.slice(0, midpoint).map((origin, index) => ({
          origin,
          process: values[midpoint + index],
        }));
      }

      const processIndex = values.findIndex(item => processPattern.test(item));
      if (processIndex >= 0) {
        const beforeProcess = values.slice(0, processIndex);
        const afterProcess = values.slice(processIndex + 1);
        const component = { process: values[processIndex] };

        if (beforeProcess.length >= 1) component.origin = beforeProcess[0];
        if (beforeProcess.length >= 2) {
          const second = beforeProcess[1];
          if (/站|station/i.test(second)) {
            component.processingStation = normalizeLocationText(second);
          } else {
            component.origin = `${component.origin} ${second}`.trim();
          }
        }
        if (beforeProcess.length >= 3) {
          component.variety = beforeProcess[2];
        }
        if (afterProcess.length > 0 && !component.variety) {
          component.variety = afterProcess[0];
        }
        return [component];
      }

      return components;
    };

    const normalizeComponentLocations = target => {
      if (!Array.isArray(target.blendComponents)) return;
      target.blendComponents = target.blendComponents.map(component => {
        if (!component || typeof component !== 'object') return component;
        return {
          ...component,
          origin: normalizeLocationText(component.origin),
          estate: normalizeLocationText(component.estate),
          processingStation: normalizeLocationText(component.processingStation),
        };
      });
    };

    const normalizeBlendComponentDuplicates = target => {
      if (!Array.isArray(target.blendComponents)) return;

      const componentFields = BEAN_COMPONENT_FIELD_IDS;
      const normalizeComponentText = value =>
        typeof value === 'string'
          ? value.replace(/\s+/g, ' ').trim().toLowerCase()
          : '';
      const collapseRepeatedText = value => {
        const normalized = value.replace(/\s+/g, ' ').trim();
        const tokens = normalized.split(' ');
        if (tokens.length < 2 || tokens.length % 2 !== 0) return normalized;

        const midpoint = tokens.length / 2;
        const first = tokens.slice(0, midpoint).join(' ');
        const second = tokens.slice(midpoint).join(' ');
        return first.toLowerCase() === second.toLowerCase()
          ? first
          : normalized;
      };
      const getComponentKeys = component =>
        componentFields.filter(key => {
          const value = component?.[key];
          return Array.isArray(value)
            ? value.some(item => typeof item === 'string' && item.trim())
            : typeof value === 'string' && value.trim();
        });

      const repeatedVarietyRows = new Set();
      const components = target.blendComponents
        .map(component =>
          component && typeof component === 'object'
            ? cleanValue(component, allowedComponentKeys)
            : component
        )
        .filter(
          component =>
            component &&
            typeof component === 'object' &&
            !Array.isArray(component)
        )
        .map((component, index) => {
          const next = { ...component };
          if (typeof next.variety === 'string') {
            next.variety = collapseRepeatedText(next.variety);
            if (
              normalizeComponentText(next.variety) !==
              normalizeComponentText(component.variety)
            ) {
              repeatedVarietyRows.add(index);
            }
          }
          return next;
        });

      const removedIndexes = new Set();
      const canMergeVarietyRow =
        components.length === 2 &&
        components.every(component => component.percentage === undefined) &&
        !/成分\s*\d+/.test(String(target.notes ?? ''));

      components.forEach((component, index) => {
        const componentKeys = getComponentKeys(component);
        if (
          !canMergeVarietyRow ||
          !repeatedVarietyRows.has(index) ||
          componentKeys.length !== 1 ||
          componentKeys[0] !== 'variety' ||
          typeof component.variety !== 'string'
        ) {
          return;
        }

        const variety = component.variety;
        const normalizedVariety = normalizeComponentText(variety);
        const duplicatedByCompleteComponent = components.some(
          (candidate, candidateIndex) =>
            candidateIndex !== index &&
            !removedIndexes.has(candidateIndex) &&
            normalizeComponentText(candidate.variety) === normalizedVariety &&
            getComponentKeys(candidate).some(key => key !== 'variety')
        );

        if (duplicatedByCompleteComponent) {
          removedIndexes.add(index);
          return;
        }

        const mergeTargets = components
          .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
          .filter(
            ({ candidate, candidateIndex }) =>
              candidateIndex !== index &&
              !removedIndexes.has(candidateIndex) &&
              !candidate.variety &&
              getComponentKeys(candidate).some(key => key !== 'variety')
          );

        if (mergeTargets.length === 1) {
          mergeTargets[0].candidate.variety = variety;
          removedIndexes.add(index);
        }
      });

      const normalizedComponents = components.filter((component, index) => {
        if (removedIndexes.has(index)) return false;
        return (
          getComponentKeys(component).length > 0 ||
          component.percentage !== undefined ||
          /成分\s*\d+/.test(String(target.notes ?? ''))
        );
      });

      if (normalizedComponents.length > 0) {
        target.blendComponents = normalizedComponents;
      } else {
        delete target.blendComponents;
      }
    };

    const dropAdvertisingNote = target => {
      if (typeof target.notes !== 'string') return;
      // Remove only a wholly advertising note. Mixed factual/free text and its
      // original line boundaries must remain untouched.
      if (
        /^(?:(?:\d+天)?锁鲜(?:装|包装|技术)?|(?:全国)?包邮|免运费|(?:618|双11)?促销(?:活动)?)$/.test(
          target.notes.trim()
        )
      ) {
        delete target.notes;
      }
    };

    const moveGreenBeanMerchantOutOfRoaster = target => {
      if (
        typeof target.roaster !== 'string' ||
        !/裂豆师/.test(target.roaster)
      ) {
        return;
      }
      const note = '生豆商：裂豆师';
      target.notes = target.notes ? `${target.notes} / ${note}` : note;
      delete target.roaster;
    };

    const applyBeanFieldConfig = target => {
      if (!Array.isArray(target.blendComponents)) return;
      const noteParts =
        typeof target.notes === 'string' && target.notes.trim()
          ? [target.notes.trim()]
          : [];
      const appendNote = note => {
        if (note && !noteParts.includes(note)) noteParts.push(note);
      };

      target.blendComponents = target.blendComponents
        .map((component, componentIndex) => {
          if (!component || typeof component !== 'object') return component;
          const next = {};
          if (component.percentage !== undefined) {
            next.percentage = component.percentage;
          }
          BEAN_COMPONENT_FIELD_DEFINITIONS.forEach(([id, label]) => {
            const value = Array.isArray(component[id])
              ? component[id]
                  .filter(item => typeof item === 'string' && item.trim())
                  .map(item => item.trim())
              : typeof component[id] === 'string'
                ? component[id].trim()
                : '';
            if (!value || (Array.isArray(value) && value.length === 0)) return;
            if (enabledComponentKeys.has(id)) {
              next[id] = value;
              return;
            }
            const prefix =
              target.blendComponents.length > 1
                ? `成分${componentIndex + 1} `
                : '';
            appendNote(
              `${prefix}${label}：${Array.isArray(value) ? JSON.stringify(value) : value}`
            );
          });
          return next;
        })
        // Keep empty slots in blends so scoped note indexes remain stable.
        .filter(
          component =>
            target.blendComponents.length > 1 ||
            Object.keys(component).length > 0
        );

      if (target.blendComponents.length === 0) {
        delete target.blendComponents;
      }
      if (noteParts.length > 0) {
        target.notes = noteParts.join(' / ');
      } else {
        delete target.notes;
      }
    };

    bean = cleanValue(bean, allowedBeanKeys);
    if (
      !bean.blendComponents &&
      (bean.blenderComponents || bean.blend_components || bean.components)
    ) {
      bean.blendComponents =
        bean.blenderComponents || bean.blend_components || bean.components;
      delete bean.blenderComponents;
      delete bean.blend_components;
      delete bean.components;
    }
    if (bean.blendComponents && !Array.isArray(bean.blendComponents)) {
      bean.blendComponents = [bean.blendComponents];
    }
    if (bean.blendComponents) {
      bean.blendComponents = normalizeFlatComponents(bean.blendComponents);
    }
    normalizeComponentLocations(bean);
    normalizeBlendComponentDuplicates(bean);
    if (bean.notes) {
      bean.notes = normalizeAltitudeNote(normalizeNote(bean.notes));
      if (!bean.notes) delete bean.notes;
    }
    applyBeanFieldConfig(bean);
    dropAdvertisingNote(bean);
    moveGreenBeanMerchantOutOfRoaster(bean);
    // The form supplies its own compatibility default. Extraction should not
    // turn an unreadable or missing usage into a claimed packaging fact.
    if (!['filter', 'espresso', 'omni'].includes(bean.beanType))
      delete bean.beanType;
    if (bean.roastDate && !isValidDate(bean.roastDate)) {
      delete bean.roastDate;
    }
    if (bean.capacity === 0) delete bean.capacity;
    if (bean.price === 0) delete bean.price;
    return bean;
  };

  if (Array.isArray(beanData)) {
    beanData = beanData.map(normalizeBean);
  } else {
    beanData = normalizeBean(beanData);
  }

  const dataArray = Array.isArray(beanData) ? beanData : [beanData];
  dataArray.forEach(item => {
    if (!item || typeof item !== 'object') {
      throw new Error('识别结果格式无效');
    }
    if (!item.name || typeof item.name !== 'string' || !item.name.trim()) {
      throw new Error('识别结果缺少咖啡豆名称');
    }
  });

  return beanData;
}

function parseMethodResponse(aiText) {
  const payload = stripCodeFence(aiText);
  let methodData = JSON.parse(payload);

  if (
    methodData &&
    typeof methodData === 'object' &&
    !Array.isArray(methodData)
  ) {
    const possibleKeys = ['method', '方案', 'data'];
    for (const key of possibleKeys) {
      if (methodData[key] && typeof methodData[key] === 'object') {
        methodData = methodData[key];
        break;
      }
    }
  }

  if (methodData?.params?.stages && !Array.isArray(methodData.params.stages)) {
    methodData.params.stages = [methodData.params.stages];
  }

  if (Array.isArray(methodData?.params?.stages)) {
    methodData.params.stages = methodData.params.stages.map(stage => {
      const current = { ...stage };
      if (typeof current.duration === 'string') {
        current.duration = parseInt(current.duration, 10) || 0;
      }
      if (typeof current.water === 'number') {
        current.water = String(current.water);
      }
      return current;
    });
  }

  if (!methodData || typeof methodData !== 'object') {
    throw new Error('识别结果格式无效');
  }
  if (!methodData.name || typeof methodData.name !== 'string') {
    throw new Error('识别结果缺少方案名称');
  }
  if (!methodData.params || typeof methodData.params !== 'object') {
    throw new Error('识别结果缺少方案参数');
  }
  if (
    !Array.isArray(methodData.params.stages) ||
    methodData.params.stages.length === 0
  ) {
    throw new Error('识别结果缺少冲煮步骤');
  }

  return methodData;
}

async function parseImageFromRequest(request) {
  const formData = await request.formData();
  const file = formData.get('image');
  const beanFieldConfigValue = formData.get('beanFieldConfig');

  if (!(file instanceof File)) {
    throw new Error('请上传图片文件');
  }

  const image = await readRecognitionImageFile(file);
  const buffer = Buffer.from(await image.arrayBuffer());
  const mimeType = image.type;

  const base64 = buffer.toString('base64');
  let beanFieldConfig = DEFAULT_BEAN_FIELD_CONFIG;
  if (typeof beanFieldConfigValue === 'string' && beanFieldConfigValue.trim()) {
    try {
      beanFieldConfig = normalizeBeanFieldConfig(
        JSON.parse(beanFieldConfigValue)
      );
    } catch {
      beanFieldConfig = DEFAULT_BEAN_FIELD_CONFIG;
    }
  }

  return {
    mimeType,
    imageUrl: `data:${mimeType};base64,${base64}`,
    beanFieldConfig,
  };
}

function buildYearlyDataSummary(username, year, stats) {
  const displayName = username || '咖啡爱好者';
  const currentYear = year || new Date().getFullYear();
  return `
## 用户信息
- 用户名: ${displayName}
- 统计年份: ${currentYear}

## 咖啡豆数据
- 购买豆子数量: ${stats.beanCount || 0} 款
- 总重量: ${stats.totalWeight || 0} 克
- 总花费: ${stats.totalCost || 0} 元
- 平均单价: ${stats.avgPrice || 0} 元/包

## 偏好分析
- 最爱烘焙商: ${stats.favoriteRoaster || '暂无数据'}（购买 ${stats.favoriteRoasterCount || 0} 次）
- 最爱产地 TOP3: ${(stats.topOrigins || []).join('、') || '暂无数据'}
- 最爱品种 TOP3: ${(stats.topVarieties || []).join('、') || '暂无数据'}
- 最爱处理法 TOP3: ${(stats.topProcesses || []).join('、') || '暂无数据'}
- 烘焙度偏好: ${stats.roastPreference || '暂无数据'}

## 冲煮数据
- 冲煮次数: ${stats.brewCount || 0} 次
- 常用器具: ${(stats.topEquipments || []).join('、') || '暂无数据'}
- 最早冲煮时间: ${stats.earliestBrewTime || '暂无数据'}
- 最晚冲煮时间: ${stats.latestBrewTime || '暂无数据'}
- 平均评分: ${stats.avgRating || '暂无数据'}
`;
}

function createSSEHeaders() {
  return {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
}

async function handleBeanRecognition(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return noContentResponse(request, env);
  if (request.method !== 'POST') {
    return errorResponse(request, env, 'Method Not Allowed', 405);
  }
  const apiKey = getQiniuApiKey(env);
  if (!apiKey) {
    return errorResponse(request, env, '缺少 QINIU_API_KEY 环境变量', 500);
  }

  try {
    const { imageUrl, beanFieldConfig } = await parseImageFromRequest(request);
    const result = await callModelJSON({
      url: QINIU_CHAT_COMPLETIONS,
      apiKey,
      timeoutMs: MODEL_REQUEST_TIMEOUT_MS,
      payload: {
        model: env.BEAN_RECOGNITION_MODEL || DEFAULT_VISION_RECOGNITION_MODEL,
        messages: [
          {
            role: 'system',
            content: buildBeanRecognitionPrompt(beanFieldConfig),
          },
          {
            role: 'user',
            content: [{ type: 'image_url', image_url: { url: imageUrl } }],
          },
        ],
        temperature: 0,
        max_tokens: BEAN_RECOGNITION_MAX_TOKENS,
        thinking: {
          type: 'disabled',
        },
        response_format: { type: 'json_object' },
      },
    });

    const aiText = extractAssistantText(result);
    if (!aiText) {
      return errorResponse(request, env, '无法识别图片中的咖啡豆信息', 500);
    }

    const beanData = parseBeanResponse(aiText, beanFieldConfig);
    return jsonResponse(request, env, {
      success: true,
      data: beanData,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    const message = normalizeRecognitionErrorMessage(
      error?.message || '服务器内部错误'
    );
    const status =
      message.includes('请上传图片文件') ||
      message.includes('不支持的文件类型') ||
      message.includes('文件过大') ||
      message.includes('文件名包含非法字符') ||
      message.includes('文件内容与声明')
        ? 400
        : 500;
    return errorResponse(request, env, message, status);
  }
}

async function handleMethodRecognition(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return noContentResponse(request, env);
  if (request.method !== 'POST') {
    return errorResponse(request, env, 'Method Not Allowed', 405);
  }
  const apiKey = getQiniuApiKey(env);
  if (!apiKey) {
    return errorResponse(request, env, '缺少 QINIU_API_KEY 环境变量', 500);
  }

  try {
    const { imageUrl } = await parseImageFromRequest(request);
    const result = await callModelJSON({
      url: QINIU_CHAT_COMPLETIONS,
      apiKey,
      timeoutMs: MODEL_REQUEST_TIMEOUT_MS,
      payload: {
        model: env.METHOD_RECOGNITION_MODEL || DEFAULT_VISION_RECOGNITION_MODEL,
        messages: [
          { role: 'system', content: METHOD_RECOGNITION_PROMPT },
          {
            role: 'user',
            content: [{ type: 'image_url', image_url: { url: imageUrl } }],
          },
        ],
        temperature: 0,
        max_tokens: 2000,
        thinking: {
          type: 'disabled',
        },
        response_format: { type: 'json_object' },
      },
    });

    const aiText = extractAssistantText(result);
    if (!aiText) {
      return errorResponse(request, env, '无法识别图片中的冲煮方案信息', 500);
    }

    const methodData = parseMethodResponse(aiText);
    return jsonResponse(request, env, {
      success: true,
      data: methodData,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    const message = normalizeRecognitionErrorMessage(
      error?.message || '服务器内部错误'
    );
    const status =
      message.includes('请上传图片文件') ||
      message.includes('不支持的文件类型') ||
      message.includes('文件过大') ||
      message.includes('文件名包含非法字符') ||
      message.includes('文件内容与声明')
        ? 400
        : 500;
    return errorResponse(request, env, message, status);
  }
}

async function handleYearlyReport(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return noContentResponse(request, env);
  if (request.method !== 'POST') {
    return errorResponse(request, env, 'Method Not Allowed', 405);
  }
  const apiKey = getQiniuApiKey(env);
  if (!apiKey) {
    return errorResponse(request, env, '缺少 QINIU_API_KEY 环境变量', 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(request, env, '请求体必须为 JSON', 400);
  }

  const { username, year, stats } = body || {};
  if (!stats || typeof stats !== 'object') {
    return errorResponse(request, env, '缺少统计数据', 400);
  }

  const summary = buildYearlyDataSummary(username, year, stats);
  const payload = {
    model: YEARLY_REPORT_MODEL,
    messages: [
      { role: 'system', content: YEARLY_REPORT_PROMPT },
      { role: 'user', content: `请根据以下数据生成年度咖啡报告：\n${summary}` },
    ],
    temperature: 0.7,
    max_tokens: 2000,
    stream: true,
  };

  const upstream = await fetch(QINIU_CHAT_COMPLETIONS, {
    signal: AbortSignal.timeout(MODEL_REQUEST_TIMEOUT_MS),
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!upstream.ok) {
    const errorText = await upstream.text();
    return errorResponse(
      request,
      env,
      `报告生成失败: ${errorText || upstream.status}`,
      upstream.status
    );
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body?.getReader();
      if (!reader) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ error: '无法读取上游流' })}\n\n`)
        );
        controller.close();
        return;
      }

      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const current = line.trim();
            if (!current.startsWith('data:')) continue;

            const raw = current.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;

            try {
              const parsed = JSON.parse(raw);
              const content = parsed?.choices?.[0]?.delta?.content || '';
              if (content) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({ content })}\n\n`)
                );
              }
            } catch {
              // ignore parse errors from partial chunks
            }
          }
        }

        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`)
        );
      } catch {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ error: '生成过程中断' })}\n\n`)
        );
      } finally {
        controller.close();
      }
    },
  });

  return withCors(
    request,
    env,
    new Response(stream, {
      status: 200,
      headers: createSSEHeaders(),
    })
  );
}

export default async function onRequest(context) {
  const { request, env } = context;

  if (!isOriginAllowed(request, env)) {
    return errorResponse(request, env, 'Not allowed by CORS', 403);
  }

  const pathname = new URL(request.url).pathname;

  try {
    if (pathname === '/api/recognize-bean') {
      return await handleBeanRecognition(context);
    }

    if (pathname === '/api/yearly-report') {
      return await handleYearlyReport(context);
    }

    if (pathname === '/api/recognize-method') {
      return await handleMethodRecognition(context);
    }

    if (request.method === 'OPTIONS') return noContentResponse(request, env);
    return errorResponse(request, env, 'Not Found', 404);
  } catch (error) {
    return errorResponse(
      request,
      env,
      error?.message || '服务器内部错误',
      error?.status || 500
    );
  }
}
