import { z } from 'zod';

/**
 * The catalog management schemas (M1-2): tax rates, kitchen stations and menu
 * categories. The bodies are strict like every other body in this app: a
 * catalog route refuses surprises, because a typo that would save an extra
 * field today would surface as a mystery column on the cashier's screen.
 *
 * Names are bilingual: Arabic is what the floor works in, French is what the
 * menus of Casablanca ask for. Rates travel in basis points — `1000` is 10 %,
 * and the ceiling of `10000` is 100 % — so money math never meets a float.
 */

/** A display name in one column: Arabic mandatory, French optional. */
export const bilingualNameSchema = z
  .object({
    ar: z.preprocess(
      (value) => (typeof value === 'string' ? value.trim() : value),
      z.string().min(1).max(120),
    ),
    fr: z.preprocess(
      // An empty French field from a form arrives as "", and means "absent".
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.string().min(1).max(120).optional(),
    ),
  })
  .strict();

export type BilingualNameDto = z.infer<typeof bilingualNameSchema>;

/** The Arabic text of a name, for the uniqueness rules that work per branch. */
export const arabicNameOf = (name: BilingualNameDto): string => name.ar;

/**
 * The order of a row on its screen: stations on the KDS filter bar, categories
 * on the cashier's menu. Bounded so a stray input cannot push a button to
 * infinity.
 */
export const sortOrderSchema = z.number().int().min(0).max(99999);

/** A VAT rate in basis points: 0 to 10000, and nothing between worlds. */
export const rateBpSchema = z.number().int().min(0).max(10000);

// ---------------------------------------------------------------------------
// Tax rates
// ---------------------------------------------------------------------------

export const taxRateCreateSchema = z
  .object({
    name: bilingualNameSchema,
    rateBp: rateBpSchema,
    /** One active default per branch; making a second clears the first. */
    isDefault: z.boolean().optional().default(false),
  })
  .strict();

export type TaxRateCreateInput = z.infer<typeof taxRateCreateSchema>;

export const taxRateUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    rateBp: rateBpSchema.optional(),
    isDefault: z.boolean().optional(),
    /**
     * Archive instead of delete: there is no DELETE route in the plan, and a
     * rate an order still points at must stay readable forever. `false`
     * restores an archived row.
     */
    archived: z.boolean().optional(),
  })
  .strict();

export type TaxRateUpdateInput = z.infer<typeof taxRateUpdateSchema>;

/** A tax rate as the API answers it: dates are ISO strings over the wire. */
export const taxRateSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  rateBp: rateBpSchema,
  isDefault: z.boolean(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type TaxRateDto = z.infer<typeof taxRateSchema>;

// ---------------------------------------------------------------------------
// Stations
// ---------------------------------------------------------------------------

export const stationCreateSchema = z
  .object({
    name: bilingualNameSchema,
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict();

export type StationCreateInput = z.infer<typeof stationCreateSchema>;

export const stationUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    sortOrder: sortOrderSchema.optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export type StationUpdateInput = z.infer<typeof stationUpdateSchema>;

export const stationSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  sortOrder: sortOrderSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type StationDto = z.infer<typeof stationSchema>;

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export const categoryCreateSchema = z
  .object({
    name: bilingualNameSchema,
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict();

export type CategoryCreateInput = z.infer<typeof categoryCreateSchema>;

export const categoryUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    sortOrder: sortOrderSchema.optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export type CategoryUpdateInput = z.infer<typeof categoryUpdateSchema>;

export const categorySchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  sortOrder: sortOrderSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type CategoryDto = z.infer<typeof categorySchema>;

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/**
 * The price of one item, tax-inclusive, in minor units: `2500` is 25.00 MAD,
 * and the customer pays exactly what this says. The ceiling keeps a stray
 * form away from numbers the money math cannot hold exactly.
 */
export const itemPriceSchema = z.number().int().min(0).max(99_999_999);

/** The seconds the kitchen plans for an item; the KDS timer starts from it. */
export const prepSecondsSchema = z.number().int().min(0).max(86_400);

/**
 * The editor's free text, in either language, both optional — but an object
 * with no text at all is no description: the service stores `null` for it.
 */
export const itemDescriptionSchema = z
  .object({
    ar: z.preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.string().max(500).optional(),
    ),
    fr: z.preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.string().max(500).optional(),
    ),
  })
  .strict()
  .refine((value) => value.ar !== undefined || value.fr !== undefined, {
    message: 'At least one language must carry text',
  });

export type ItemDescription = z.infer<typeof itemDescriptionSchema>;

/** The URL the upload answered (M1-5): a path under the API, not a foreign address. */
export const itemImageUrlSchema = z
  .string()
  .max(200)
  .refine((value) => value.startsWith('/api/v1/uploads/'), {
    message: 'The image must be one the server uploaded',
  });

/**
 * One of the item's questions, as both the editor sends it and the API
 * answers it: which group, and where in the item screen's order. The link is
 * written by the item PATCH (M1-4); a group is attached to one item once.
 */
export const itemModifierGroupLinkSchema = z
  .object({
    modifierGroupId: z.string().uuid(),
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict();

export type ItemModifierGroupLink = z.infer<typeof itemModifierGroupLinkSchema>;

export const itemCreateSchema = z
  .object({
    name: bilingualNameSchema,
    categoryId: z.string().uuid(),
    price: itemPriceSchema,
    taxRateId: z.string().uuid(),
    /** An item the kitchen never prepares, such as a bottled drink, sends null. */
    stationId: z.string().uuid().nullable().optional(),
    prepSeconds: prepSecondsSchema.optional().default(0),
    sortOrder: sortOrderSchema.optional().default(0),
    description: itemDescriptionSchema.nullable().optional(),
    imageUrl: itemImageUrlSchema.nullable().optional(),
    /**
     * A combo arrives as an item of type `combo`; its groups of choices are
     * M1-4's own routes, so creating the shell is all this field does.
     */
    type: z.enum(['simple', 'combo']).optional().default('simple'),
  })
  .strict();

export type ItemCreateInput = z.infer<typeof itemCreateSchema>;

export const itemUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    categoryId: z.string().uuid().optional(),
    price: itemPriceSchema.optional(),
    taxRateId: z.string().uuid().optional(),
    stationId: z.string().uuid().nullable().optional(),
    prepSeconds: prepSecondsSchema.optional(),
    sortOrder: sortOrderSchema.optional(),
    description: itemDescriptionSchema.nullable().optional(),
    imageUrl: itemImageUrlSchema.nullable().optional(),
    /**
     * The whole list of the item's questions, in the order the item screen
     * asks them: sending it replaces every link, omitting it touches none —
     * so one PATCH archives, reprices and re-attaches in one signed write.
     * A group can be attached once: a duplicate is refused (M1-4).
     */
    modifierGroups: z.array(itemModifierGroupLinkSchema).optional(),
    /**
     * Archive instead of delete, like every catalog row: a past order keeps
     * pointing at the item, so nothing here ever deletes a row. The 86 toggle
     * of a sold-out item is the availability route's own key, not a PATCH.
     */
    archived: z.boolean().optional(),
  })
  .strict();

export type ItemUpdateInput = z.infer<typeof itemUpdateSchema>;

export const itemSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  categoryId: z.string().uuid(),
  type: z.enum(['simple', 'combo']),
  price: itemPriceSchema,
  taxRateId: z.string().uuid(),
  stationId: z.string().uuid().nullable(),
  prepSeconds: prepSecondsSchema,
  sortOrder: sortOrderSchema,
  isAvailable: z.boolean(),
  /** The editor's text, null when neither language carries any. */
  description: itemDescriptionSchema.nullable(),
  imageUrl: z.string().nullable(),
  /** The item's questions in screen order, for the editor (M1-4). */
  modifierGroups: z.array(itemModifierGroupLinkSchema),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ItemDto = z.infer<typeof itemSchema>;

/**
 * One item as the cashier's menu carries it: every field the POS screen and
 * the KDS timer read, and none of the bookkeeping the floor never asks about.
 */

// ---------------------------------------------------------------------------
// Lists and the query of the list route
// ---------------------------------------------------------------------------

/**
 * The list route answers active rows by default, because the cashier and the
 * kitchen only ever pick from those. The management screen asks for the
 * archive explicitly with `?includeArchived=true`.
 */
export const listCatalogQuerySchema = z
  .object({
    includeArchived: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => value === 'true'),
  })
  .strict();

export type ListCatalogQuery = z.infer<typeof listCatalogQuerySchema>;

export const taxRateListSchema = z.array(taxRateSchema);
export type TaxRateListDto = z.infer<typeof taxRateListSchema>;

export const stationListSchema = z.array(stationSchema);
export type StationListDto = z.infer<typeof stationListSchema>;

export const categoryListSchema = z.array(categorySchema);
export type CategoryListDto = z.infer<typeof categoryListSchema>;

export const itemListSchema = z.array(itemSchema);
export type ItemListDto = z.infer<typeof itemListSchema>;

/**
 * The body of the availability route (M1-6): the one field the sold-out
 * toggle sends. It has a route of its own — `PATCH /items/:id/availability`
 * behind `availability.write` — because the floor toggles it, while the item
 * PATCH stays the manager's write (plan §9.6).
 */
export const itemAvailabilitySchema = z
  .object({ isAvailable: z.boolean() })
  .strict();

export type ItemAvailabilityInput = z.infer<typeof itemAvailabilitySchema>;

/**
 * The menu the cashier opens: the active categories in floor order, and the
 * active items whose category is active too — an item under an archived
 * category would be a button with no group, so the menu leaves it out. Both
 * lists travel in one answer, so the POS opens with one request.
 */

// ---------------------------------------------------------------------------
// Modifier groups and their options (M1-4)
// ---------------------------------------------------------------------------

/**
 * The two ends of one question: how many answers it demands and how many it
 * takes. The floor never needs more than a few hundred, so the ceiling keeps
 * a stray form away from numbers the cashier screen cannot render.
 */
export const minSelectionsSchema = z.number().int().min(0).max(999);
export const maxSelectionsSchema = z.number().int().min(1).max(999);

/**
 * What one answer adds to the line price, in minor units. Negative is legal:
 * a "without salad" that costs less is a promise the receipt has to keep.
 */
export const priceDeltaSchema = z
  .number()
  .int()
  .min(-99_999_999)
  .max(99_999_999);

/** خيارُ سؤالٍ كما يعرضه الكاشير: بالاسم والفرق ومحطته وتوفره (M2-14). */
export const menuItemOptionSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  priceDelta: priceDeltaSchema,
  stationId: z.string().uuid().nullable(),
  isAvailable: z.boolean(),
});

export type MenuItemOptionDto = z.infer<typeof menuItemOptionSchema>;

/** سؤالُ الصنف بحدودِه وخياراتِه بترتيبها. */
export const menuItemGroupSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  minSelections: z.number().int().min(0),
  maxSelections: z.number().int().min(1).nullable(),
  options: z.array(menuItemOptionSchema),
});

export type MenuItemGroupDto = z.infer<typeof menuItemGroupSchema>;

/** بديلُ وجبةٍ كما يعرضه الكاشير. */
export const menuComboChoiceSchema = z.object({
  itemId: z.string().uuid(),
  name: bilingualNameSchema,
  priceDelta: priceDeltaSchema,
  stationId: z.string().uuid().nullable(),
  isAvailable: z.boolean(),
});

export type MenuComboChoiceDto = z.infer<typeof menuComboChoiceSchema>;

/** مجموعةُ مكوّنات الوجبة ببدائلها وافتراضيها. */
export const menuComboGroupSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  minSelections: z.number().int().min(0),
  maxSelections: z.number().int().min(1).nullable(),
  choices: z.array(menuComboChoiceSchema),
  /** ما يقامه المحرك حين لا يختار الكاشير؛ null بلا افتراضي معرَّف. */
  defaultItemId: z.string().uuid().nullable(),
});

export type MenuComboGroupDto = z.infer<typeof menuComboGroupSchema>;

/**
 * طريقةُ الدفع كما يقرأها الكاشير من المنيو (M2-15): النشيطة وحدها، وبلا
 * مفاتيح الإدارة — فشاشةُ الدفع تعرض ما تقبله ولا تلمس ما تخزنه. قرارُ
 * حملها في جواب المنيو موثق في `todo.md` (نمط قرار §9.22: الأرضية تقرأ
 * قرارَ الفرع من طلبِ المنيو الواحد، لأن مسارات الإعدادات خلف `branch.write`
 * لا يملكه الكاشير).
 */
export const menuTenderSchema = z
  .object({
    id: z.string().uuid(),
    name: bilingualNameSchema,
    kind: z.enum(['cash', 'card', 'other']),
    requiresReference: z.boolean(),
  })
  .strict();

export type MenuTenderDto = z.infer<typeof menuTenderSchema>;

export const menuItemSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  categoryId: z.string().uuid(),
  type: z.enum(['simple', 'combo']),
  price: itemPriceSchema,
  taxRateId: z.string().uuid(),
  /** معدلُ الصنف نقاطَ أساس، كما تحمله لقطةُ التسعير — فالمعاينة تقسم بلا سؤال. */
  taxRateBp: z.number().int(),
  stationId: z.string().uuid().nullable(),
  prepSeconds: prepSecondsSchema,
  sortOrder: sortOrderSchema,
  isAvailable: z.boolean(),
  /** أسئلةُ الصنف بترتيبها (M2-14): نافذةُ الخيارات تقرأها كما هي. */
  modifierGroups: z.array(menuItemGroupSchema),
  /** مجموعاتُ الوجبة ببدائلها (M2-14). */
  comboGroups: z.array(menuComboGroupSchema),
});

export type MenuItemDto = z.infer<typeof menuItemSchema>;

export const menuSchema = z
  .object({
    categories: categoryListSchema,
    items: z.array(menuItemSchema),
    /**
     * قرارُ التوصيل كما يحمله الخادم في لقطة التسعير (§5.9): اسمُ الأجرة
     * ثنائي اللغة، ومعدلُها المعدلُ الافتراضي للفرع — وغيابُهما يعني أن
     * التوصيل لا يسعَّر قبل أن يقرر الفرع (M2-4، قرار §9.13).
     */
    deliveryFeeName: bilingualNameSchema.optional(),
    deliveryTaxRateId: z.string().uuid().optional(),
    deliveryTaxRateBp: z.number().int().optional(),
    /**
     * طرقُ الدفع النشيطة وحدُّ الخصم وقاعدةُ الوردية (M2-15 وM3-6): ما
     * تحتاجه شاشةُ الدفع وشاشةُ الوردية من قرار الفرع، في طلبِ المنيو
     * نفسه — فالكاشير لا يملك مسارات الإعدادات.
     */
    tenders: z.array(menuTenderSchema),
    discountMaxBp: z.number().int().min(0).max(10_000),
    /** البيعُ بلا ورديةٍ مفتوحةٍ مرفوضٌ على هذا الفرع ما دام صحيحاً. */
    requireOpenShift: z.boolean(),
    /** الفرقُ النقديُّ فوق هذا السقفٍ بالسنتيم يطلب موافقةٍ عند الإغلاق. */
    cashVarianceLimitMinor: z.number().int().min(0),
  })
  .strict();

export type MenuDto = z.infer<typeof menuSchema>;

export const modifierGroupCreateSchema = z
  .object({
    name: bilingualNameSchema,
    minSelections: minSelectionsSchema.optional().default(0),
    maxSelections: maxSelectionsSchema.nullable().optional().default(null),
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict()
  .refine((input) => input.minSelections <= (input.maxSelections ?? Infinity), {
    message: 'minSelections must not exceed maxSelections',
  });

export type ModifierGroupCreateInput = z.infer<
  typeof modifierGroupCreateSchema
>;

export const modifierGroupUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    minSelections: minSelectionsSchema.optional(),
    maxSelections: maxSelectionsSchema.nullable().optional(),
    sortOrder: sortOrderSchema.optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  // When both ends arrive the schema judges them; when one arrives the
  // service merges it with the stored value and judges the pair there.
  .refine(
    (input) =>
      input.minSelections === undefined ||
      input.maxSelections === undefined ||
      input.maxSelections === null ||
      input.minSelections <= input.maxSelections,
    { message: 'minSelections must not exceed maxSelections' },
  );

export type ModifierGroupUpdateInput = z.infer<
  typeof modifierGroupUpdateSchema
>;

export const modifierOptionSchema = z.object({
  id: z.string().uuid(),
  modifierGroupId: z.string().uuid(),
  name: bilingualNameSchema,
  priceDelta: priceDeltaSchema,
  /** Null for an answer the item's own station already covers. */
  stationId: z.string().uuid().nullable(),
  /** Toggled at 86 from the POS; a sold-out answer the pricing refuses (M2-9). */
  isAvailable: z.boolean(),
  isDefault: z.boolean(),
  sortOrder: sortOrderSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ModifierOptionDto = z.infer<typeof modifierOptionSchema>;

/** A group as the editor reads it: the question and every answer under it. */
export const modifierGroupSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  minSelections: minSelectionsSchema,
  maxSelections: maxSelectionsSchema.nullable(),
  sortOrder: sortOrderSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  options: z.array(modifierOptionSchema),
});

export type ModifierGroupDto = z.infer<typeof modifierGroupSchema>;

export const modifierOptionCreateSchema = z
  .object({
    modifierGroupId: z.string().uuid(),
    name: bilingualNameSchema,
    priceDelta: priceDeltaSchema.optional().default(0),
    stationId: z.string().uuid().nullable().optional(),
    isDefault: z.boolean().optional().default(false),
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict();

export type ModifierOptionCreateInput = z.infer<
  typeof modifierOptionCreateSchema
>;

export const modifierOptionUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    priceDelta: priceDeltaSchema.optional(),
    stationId: z.string().uuid().nullable().optional(),
    isDefault: z.boolean().optional(),
    sortOrder: sortOrderSchema.optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export type ModifierOptionUpdateInput = z.infer<
  typeof modifierOptionUpdateSchema
>;

// ---------------------------------------------------------------------------
// Combos: the groups of choices of one meal (M1-4)
// ---------------------------------------------------------------------------

/** One choice inside a combo group, as the editor sends it. */
export const comboComponentInputSchema = z
  .object({
    itemId: z.string().uuid(),
    priceDelta: priceDeltaSchema.optional().default(0),
    isDefault: z.boolean().optional().default(false),
    sortOrder: sortOrderSchema.optional().default(0),
  })
  .strict();

export type ComboComponentInput = z.infer<typeof comboComponentInputSchema>;

/** The item behind one choice, as the editor renders it. */
export const comboComponentItemSchema = z.object({
  id: z.string().uuid(),
  name: bilingualNameSchema,
  price: itemPriceSchema,
  isAvailable: z.boolean(),
  archivedAt: z.string().nullable(),
});

export type ComboComponentItemDto = z.infer<typeof comboComponentItemSchema>;

export const comboComponentSchema = z.object({
  itemId: z.string().uuid(),
  priceDelta: priceDeltaSchema,
  isDefault: z.boolean(),
  sortOrder: sortOrderSchema,
  item: comboComponentItemSchema,
});

export type ComboComponentDto = z.infer<typeof comboComponentSchema>;

export const comboGroupCreateSchema = z
  .object({
    /** The meal the group belongs to; the item must be of type `combo`. */
    comboItemId: z.string().uuid(),
    name: bilingualNameSchema,
    minSelections: minSelectionsSchema.optional().default(1),
    maxSelections: maxSelectionsSchema.nullable().optional().default(null),
    sortOrder: sortOrderSchema.optional().default(0),
    /** The choices may arrive later: the meal is built step by step. */
    items: z.array(comboComponentInputSchema).optional().default([]),
  })
  .strict()
  .refine((input) => input.minSelections <= (input.maxSelections ?? Infinity), {
    message: 'minSelections must not exceed maxSelections',
  })
  .refine(
    (input) => input.items.filter((choice) => choice.isDefault).length <= 1,
    {
      message: 'a combo group holds one default choice',
    },
  );

export type ComboGroupCreateInput = z.infer<typeof comboGroupCreateSchema>;

export const comboGroupUpdateSchema = z
  .object({
    name: bilingualNameSchema.optional(),
    minSelections: minSelectionsSchema.optional(),
    maxSelections: maxSelectionsSchema.nullable().optional(),
    sortOrder: sortOrderSchema.optional(),
    /** Sending `items` replaces every choice of the group; omitting keeps them. */
    items: z.array(comboComponentInputSchema).optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.minSelections === undefined ||
      input.maxSelections === undefined ||
      input.maxSelections === null ||
      input.minSelections <= input.maxSelections,
    { message: 'minSelections must not exceed maxSelections' },
  )
  .refine(
    (input) =>
      input.items === undefined ||
      input.items.filter((c) => c.isDefault).length <= 1,
    { message: 'a combo group holds one default choice' },
  );

export type ComboGroupUpdateInput = z.infer<typeof comboGroupUpdateSchema>;

/** One part of a meal, as the editor reads it: the question and its choices. */
export const comboGroupSchema = z.object({
  id: z.string().uuid(),
  comboItemId: z.string().uuid(),
  name: bilingualNameSchema,
  minSelections: minSelectionsSchema,
  maxSelections: maxSelectionsSchema.nullable(),
  sortOrder: sortOrderSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  items: z.array(comboComponentSchema),
});

export type ComboGroupDto = z.infer<typeof comboGroupSchema>;

// ---------------------------------------------------------------------------
// Lists (M1-4)
// ---------------------------------------------------------------------------

export const modifierGroupListSchema = z.array(modifierGroupSchema);
export type ModifierGroupListDto = z.infer<typeof modifierGroupListSchema>;

export const modifierOptionListSchema = z.array(modifierOptionSchema);
export type ModifierOptionListDto = z.infer<typeof modifierOptionListSchema>;

export const comboGroupListSchema = z.array(comboGroupSchema);
export type ComboGroupListDto = z.infer<typeof comboGroupListSchema>;
