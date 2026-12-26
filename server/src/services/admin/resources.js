import { z } from 'zod';
import { PROHIBITED_CATEGORIES } from '../schemas/matching.js';
import { TRAIT_KEYS } from '../astro/traits.js';
import { FIELD_KEYS } from '../astro/careerConfig.js';
import { WORK_STYLES } from '../astro/jobMatchConfig.js';

/**
 * Admin-editable lookup tables (Section 13: taxonomy, categories, profile lists, languages & countries,
 * AI roles & pricing, plan templates, prohibited rules, helplines). One description per table drives the
 * server validation (zod built from the fields), the generic CRUD service and the client's table + form.
 *
 * Field types: key, text, longtext, int, number, bool, enum, labels (jsonb {lang: text}), json, tags
 * (text[]), ref (another resource; value = its id/key), date.
 * Roles: `view` and `edit` are minimum roles (moderator < admin < super_admin).
 * `remove`: 'hard' (delete row), 'deactivate' (set active = false) or false.
 * `clear`: in-memory caches to clear after a change (lookup, taxonomy, rules).
 */
const FEED_TYPES = ['weakness', 'hobby', 'age_essential', 'tech', 'world'];
const DISCIPLINES = [
  'psychology',
  'mental_health',
  'health',
  'economics',
  'finance',
  'law',
  'safety',
  'skills',
  'tech',
  'world',
  'mathematics',
];
const STAGES = ['past', 'now', 'next', 'horizon'];
const HELPLINE_CATEGORIES = [
  'general_crisis',
  'mental_health',
  'child_protection',
  'women',
  'police',
  'ambulance',
  'fire',
  'other',
];

export const RESOURCES = {
  taxonomy: {
    table: 'taxonomy_topics',
    pk: ['topic_key'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    clear: ['taxonomy', 'lookup'],
    search: ['topic_key', 'labels->>en'],
    sort: 'topic_key',
    fields: [
      { name: 'topic_key', type: 'key', required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      { name: 'feed_type', type: 'enum', options: FEED_TYPES, required: true, list: true, filter: true },
      // DECISION: discipline stays free text with suggestions: new disciplines need no code change.
      {
        name: 'discipline',
        type: 'text',
        suggestions: DISCIPLINES,
        required: true,
        maxLength: 40,
        list: true,
        filter: true,
      },
      { name: 'sensitive', type: 'bool', list: true, filter: true },
      { name: 'country_sensitive', type: 'bool', list: true },
      { name: 'situation_sensitive', type: 'bool' },
      { name: 'min_age', type: 'int', min: 18, max: 120, default: 18 },
      { name: 'aliases', type: 'tags' },
      // Offered to the companion chat for tagging (0014; the imported title catalog is not).
      { name: 'chat_taggable', type: 'bool', default: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  categories: {
    table: 'life_categories',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    clear: ['lookup'],
    search: ['key', 'labels->>en'],
    sort: 'sort_order',
    softDeleteColumn: 'deleted_at',
    fields: [
      { name: 'key', type: 'key', required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      { name: 'descriptions', type: 'labels' },
      { name: 'icon', type: 'text', maxLength: 40, list: true },
      { name: 'parent_id', type: 'ref', ref: 'categories' },
      { name: 'is_free_always', type: 'bool', list: true },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, default: 0, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  category_topics: {
    table: 'category_topics',
    pk: ['category_id', 'topic_key'],
    view: 'admin',
    edit: 'admin',
    // Shown as "Sub categories". DECISION: deactivate, not delete: the feed skips inactive links,
    // while past deliveries and reviewer scope keep working.
    remove: 'deactivate',
    counts: 'articles', // each row carries article_count (non-deleted articles of the topic)
    sort: 'sort_order',
    fields: [
      {
        name: 'category_id',
        type: 'ref',
        ref: 'categories',
        required: true,
        immutable: true,
        list: true,
        filter: true,
      },
      {
        name: 'topic_key',
        type: 'ref',
        ref: 'taxonomy',
        required: true,
        immutable: true,
        list: true,
        badge: 'article_count',
        // The form also offers "+ New sub category": the topic is created from a typed name (crudService).
        creatable: true,
      },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, default: 0, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  audience_rules: {
    table: 'category_audience_rules',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'hard',
    sort: 'priority',
    sortDesc: true,
    fields: [
      { name: 'category_id', type: 'ref', ref: 'categories', required: true, list: true, filter: true },
      {
        name: 'mode',
        type: 'enum',
        options: ['recommended', 'available', 'hidden'],
        required: true,
        list: true,
        filter: true,
      },
      { name: 'age_group_id', type: 'ref', ref: 'age_groups', list: true },
      { name: 'life_situation', type: 'ref', ref: 'life_situations', list: true },
      { name: 'field_id', type: 'ref', ref: 'fields', list: true },
      { name: 'priority', type: 'int', min: -1000, max: 1000, default: 0, list: true },
    ],
  },
  age_groups: {
    table: 'age_groups',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    clear: ['lookup'],
    sort: 'sort_order',
    fields: [
      {
        name: 'key',
        type: 'text',
        pattern: '^[0-9]{2}(-[0-9]{2,3}|\\+)$',
        required: true,
        immutable: true,
        list: true,
      },
      { name: 'min_age', type: 'int', min: 18, max: 150, required: true, list: true },
      { name: 'max_age', type: 'int', min: 18, max: 150, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, required: true, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  life_situations: {
    table: 'life_situations',
    pk: ['key'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    clear: ['lookup'],
    sort: 'sort_order',
    fields: [
      { name: 'key', type: 'key', required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      { name: 'asks_study_field', type: 'bool', list: true },
      { name: 'asks_work_field', type: 'bool', list: true },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, required: true, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  fields: {
    table: 'fields',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    clear: ['lookup'],
    search: ['key', 'labels->>en'],
    sort: 'sort_order',
    fields: [
      { name: 'key', type: 'key', required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      {
        name: 'scope',
        type: 'enum',
        options: ['study', 'work', 'both'],
        required: true,
        list: true,
        filter: true,
      },
      { name: 'parent_id', type: 'ref', ref: 'fields', list: true },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, required: true, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  languages: {
    table: 'languages',
    pk: ['code'],
    view: 'admin',
    edit: 'admin',
    remove: false,
    clear: ['lookup'],
    sort: 'sort_order',
    fields: [
      { name: 'code', type: 'text', pattern: '^[a-z]{2,3}$', required: true, immutable: true, list: true },
      { name: 'native_name', type: 'text', maxLength: 60, required: true, list: true },
      { name: 'english_name', type: 'text', maxLength: 60, required: true, list: true },
      { name: 'rtl', type: 'bool', list: true },
      { name: 'speech_locale', type: 'text', pattern: '^[a-z]{2,3}(-[A-Z]{2})?$', list: true },
      { name: 'font_family', type: 'text', maxLength: 80 },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, default: 0 },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  countries: {
    table: 'countries',
    pk: ['code'],
    view: 'admin',
    edit: 'admin',
    create: false,
    remove: false,
    clear: ['lookup'],
    search: ['code', 'names->>en'],
    sort: 'code',
    fields: [
      { name: 'code', type: 'text', pattern: '^[A-Z]{2}$', required: true, immutable: true, list: true },
      { name: 'names', type: 'labels', required: true, list: true },
      { name: 'default_language', type: 'ref', ref: 'languages', list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  regions: {
    table: 'regions',
    pk: ['code'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    clear: ['lookup'],
    search: ['code', 'names->>en'],
    sort: 'code',
    fields: [
      {
        name: 'code',
        type: 'text',
        pattern: '^[A-Z]{2}-[A-Z0-9]{1,6}$',
        required: true,
        immutable: true,
        list: true,
      },
      {
        name: 'country',
        type: 'ref',
        ref: 'countries',
        required: true,
        immutable: true,
        list: true,
        filter: true,
      },
      { name: 'names', type: 'labels', required: true, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  ai_roles: {
    table: 'ai_roles',
    pk: ['key'],
    view: 'admin',
    edit: 'admin',
    create: false,
    remove: false,
    sort: 'sort_order',
    history: true, // prompt version history = audit log entries with before/after
    fields: [
      { name: 'key', type: 'text', required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      { name: 'icon', type: 'text', maxLength: 40, list: true },
      { name: 'prompt_addon', type: 'longtext', required: true, maxLength: 4000 },
      { name: 'sort_order', type: 'int', min: 0, max: 1000, required: true, list: true },
      { name: 'active', type: 'bool', default: true, list: true },
    ],
  },
  model_pricing: {
    table: 'ai_model_pricing',
    pk: ['model'],
    view: 'admin',
    edit: 'super_admin',
    remove: 'hard',
    sort: 'model',
    fields: [
      {
        name: 'model',
        type: 'text',
        pattern: '^[a-z0-9][a-z0-9.\\-]{1,80}$',
        required: true,
        immutable: true,
        list: true,
      },
      { name: 'input_usd_per_million', type: 'number', min: 0, max: 1000, required: true, list: true },
      { name: 'output_usd_per_million', type: 'number', min: 0, max: 1000, required: true, list: true },
    ],
  },
  plan_templates: {
    table: 'plan_templates',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'deactivate',
    sort: 'version',
    fields: [
      { name: 'age_group_id', type: 'ref', ref: 'age_groups', required: true, list: true, filter: true },
      {
        name: 'life_situation',
        type: 'text',
        pattern: '^[a-z_]+$',
        default: 'any',
        list: true,
        help: 'any_or_situation',
      },
      { name: 'country', type: 'text', pattern: '^(GLOBAL|[A-Z]{2})$', default: 'GLOBAL', list: true },
      { name: 'version', type: 'int', min: 1, max: 1000, default: 1, list: true },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  plan_nodes: {
    table: 'plan_template_nodes',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'hard', // refused by the database when users already have the node (IN_USE)
    sort: 'sort_order',
    search: ['title->>en'],
    fields: [
      {
        name: 'template_id',
        type: 'ref',
        ref: 'plan_templates',
        required: true,
        immutable: true,
        list: true,
        filter: true,
      },
      { name: 'dimension_key', type: 'ref', ref: 'dimensions', required: true, list: true, filter: true },
      { name: 'stage', type: 'enum', options: STAGES, required: true, list: true, filter: true },
      { name: 'title', type: 'labels', required: true, list: true },
      { name: 'description', type: 'labels', required: true },
      { name: 'linked_topic_keys', type: 'tags' },
      { name: 'sort_order', type: 'int', min: 0, max: 100000, required: true, list: true },
    ],
  },
  dimension_levels: {
    table: 'dimension_levels',
    pk: ['dimension_key', 'level'],
    view: 'admin',
    edit: 'admin',
    create: false,
    remove: false,
    sort: 'dimension_key',
    fields: [
      {
        name: 'dimension_key',
        type: 'ref',
        ref: 'dimensions',
        required: true,
        immutable: true,
        list: true,
        filter: true,
      },
      { name: 'level', type: 'int', min: 1, max: 5, required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      { name: 'description', type: 'labels', required: true },
      { name: 'criteria', type: 'json', required: true, list: true, help: 'criteria' },
    ],
  },
  prohibited_rules: {
    table: 'prohibited_rules',
    pk: ['id'],
    view: 'moderator',
    edit: 'admin',
    remove: 'hard',
    clear: ['rules'],
    search: ['pattern'],
    sort: 'category',
    fields: [
      {
        name: 'category',
        type: 'enum',
        options: PROHIBITED_CATEGORIES,
        required: true,
        list: true,
        filter: true,
      },
      { name: 'pattern', type: 'text', maxLength: 300, required: true, list: true, help: 'pattern' },
      { name: 'language', type: 'ref', ref: 'languages', list: true, filter: true },
      {
        name: 'action',
        type: 'enum',
        options: ['reject', 'review'],
        required: true,
        list: true,
        filter: true,
      },
      { name: 'active', type: 'bool', default: true, list: true, filter: true },
    ],
  },
  // My Stars job matching (0027). AI-made jobs start as drafts: users see only 'active' ones.
  job_profiles: {
    table: 'job_profiles',
    pk: ['key'],
    view: 'admin',
    edit: 'admin',
    remove: 'hard',
    search: ['key', 'labels->>en'],
    sort: 'sort_order',
    fields: [
      { name: 'key', type: 'key', required: true, immutable: true, list: true },
      { name: 'labels', type: 'labels', required: true, list: true },
      {
        name: 'traits',
        type: 'json',
        required: true,
        list: true,
        help: 'job_traits',
        // { trait: weight 1..3 }, 1-8 traits from the My Stars trait list.
        schema: z
          .partialRecord(z.enum(TRAIT_KEYS), z.number().int().min(1).max(3))
          .refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 8, '1 to 8 traits'),
      },
      { name: 'fields', type: 'tags', options: FIELD_KEYS, list: true, help: 'job_fields' },
      { name: 'work_styles', type: 'tags', options: WORK_STYLES, help: 'job_styles' },
      {
        name: 'status',
        type: 'enum',
        options: ['active', 'draft', 'inactive'],
        required: true,
        list: true,
        filter: true,
      },
      {
        name: 'source',
        type: 'enum',
        options: ['seed', 'admin', 'ai'],
        immutable: true,
        list: true,
        filter: true,
      },
      { name: 'sort_order', type: 'int', min: 0, max: 100000 },
    ],
  },
  helplines: {
    table: 'helplines',
    pk: ['id'],
    view: 'admin',
    edit: 'admin',
    remove: 'hard',
    search: ['name', 'country'],
    sort: 'country',
    fields: [
      {
        name: 'country',
        type: 'text',
        pattern: '^[A-Z]{2}$',
        required: true,
        list: true,
        filter: true,
        help: 'xx_global',
      },
      {
        name: 'category',
        type: 'enum',
        options: HELPLINE_CATEGORIES,
        required: true,
        list: true,
        filter: true,
      },
      { name: 'name', type: 'text', maxLength: 120, required: true, list: true },
      { name: 'phone', type: 'text', maxLength: 40, list: true },
      { name: 'url', type: 'text', pattern: '^https://', maxLength: 300 },
      { name: 'hours', type: 'text', maxLength: 80 },
      { name: 'languages', type: 'tags' },
      { name: 'verified_at', type: 'date', list: true },
    ],
  },
};

// Option lists for ref fields: resource → how to read {value, label}.
export const REF_SOURCES = {
  categories: { table: 'life_categories', value: 'id', labels: 'labels', key: 'key' },
  // Settings store category keys, and only categories in use can be chosen there.
  life_category_keys: { table: 'life_categories', value: 'key', labels: 'labels', key: 'key', inUse: true },
  taxonomy: { table: 'taxonomy_topics', value: 'topic_key', labels: 'labels', key: 'topic_key' },
  age_groups: { table: 'age_groups', value: 'id', labels: 'labels', key: 'key' },
  life_situations: { table: 'life_situations', value: 'key', labels: 'labels', key: 'key' },
  fields: { table: 'fields', value: 'id', labels: 'labels', key: 'key' },
  languages: { table: 'languages', value: 'code', labels: null, key: 'english_name' },
  countries: { table: 'countries', value: 'code', labels: 'names', key: 'code' },
  dimensions: { table: 'dimensions', value: 'key', labels: 'labels', key: 'key' },
  plan_templates: { table: 'plan_templates', value: 'id', labels: null, key: 'id' },
};

const LANG = /^[a-z]{2,3}$/;
const UUID = z.string().uuid();

function fieldSchema(f) {
  let s;
  switch (f.type) {
    case 'key':
      s = z.string().regex(/^[a-z][a-z0-9_]{1,59}$/, 'lowercase letters, digits and _ only');
      break;
    case 'text':
    case 'longtext': {
      s = z
        .string()
        .trim()
        .max(f.maxLength ?? (f.type === 'longtext' ? 8000 : 200));
      if (f.pattern) s = s.regex(new RegExp(f.pattern), 'wrong format');
      if (f.required) s = s.min(1);
      break;
    }
    case 'int':
      s = z
        .number()
        .int()
        .min(f.min ?? -2147483648)
        .max(f.max ?? 2147483647);
      break;
    case 'number':
      s = z
        .number()
        .min(f.min ?? -1e12)
        .max(f.max ?? 1e12);
      break;
    case 'bool':
      s = z.boolean();
      break;
    case 'enum':
      s = z.enum(f.options);
      break;
    case 'labels': {
      s = z.record(z.string().regex(LANG), z.string().trim().max(1000));
      if (f.required) s = s.refine((v) => Boolean(v.en?.trim()), 'English text is required');
      break;
    }
    case 'json':
      s = f.schema
        ? f.schema
        : z
            .unknown()
            .refine(
              (v) => v !== null && typeof v === 'object' && JSON.stringify(v).length <= 20000,
              'JSON object required',
            );
      break;
    case 'tags':
      s = f.options
        ? z.array(z.enum(f.options)).max(f.options.length)
        : z.array(z.string().trim().min(1).max(80)).max(60);
      break;
    case 'ref':
      s = ['categories', 'age_groups', 'fields', 'plan_templates'].includes(f.ref)
        ? UUID
        : z.string().trim().min(1).max(80);
      break;
    case 'date':
      s = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
      break;
    default:
      throw new Error(`unknown field type ${f.type}`);
  }
  // Optional fields accept null (and '' for text-like inputs) to clear a value.
  if (!f.required && f.type !== 'bool') {
    s = z.preprocess((v) => (v === '' ? null : v), s.nullable());
  }
  return s;
}

/** zod schema for create (required fields enforced) or update (all optional, immutable stripped). */
export function buildSchema(resource, mode) {
  const shape = {};
  for (const f of resource.fields) {
    if (mode === 'update' && f.immutable) continue;
    let s = fieldSchema(f);
    if (mode === 'update' || !f.required) s = s.optional();
    shape[f.name] = s;
  }
  return z.object(shape).strict();
}

/** What the client needs to render the table and the form (no table names). */
export function resourceMeta(name, r, role) {
  return {
    name,
    pk: r.pk,
    canEdit: hasRole(role, r.edit),
    canCreate: r.create !== false && hasRole(role, r.edit),
    remove: hasRole(role, r.edit) ? (r.remove ?? false) : false,
    search: Boolean(r.search?.length),
    sort: r.sort,
    history: Boolean(r.history),
    fields: r.fields.map(
      ({
        name: n,
        type,
        required,
        immutable,
        options,
        ref,
        list,
        filter,
        min,
        max,
        maxLength,
        pattern,
        default: d,
        suggestions,
        help,
        badge,
        creatable,
      }) => ({
        name: n,
        type,
        creatable: Boolean(creatable),
        required: Boolean(required),
        immutable: Boolean(immutable),
        options,
        ref,
        list: Boolean(list),
        filter: Boolean(filter),
        min,
        max,
        maxLength,
        pattern,
        default: d,
        suggestions,
        help,
        badge,
      }),
    ),
  };
}

export const RANK = { user: 0, reviewer: 1, moderator: 2, admin: 3, super_admin: 4 };
export const hasRole = (role, min) => (RANK[role] ?? 0) >= RANK[min];
