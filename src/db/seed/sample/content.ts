import {
  type HomeSectionKey,
  Prisma,
  type PrismaClient,
} from '../../../generated/prisma/client.js';
import {
  BrandBannerSettingsSchema,
  CategoriesSettingsSchema,
  DeliveryHighlightsSchema,
  FooterColumnsSchema,
  HeroSettingsSchema,
  SocialLinksSchema,
  TrustStripSettingsSchema,
} from '../../../modules/content/content.schemas.js';
import { sampleImage } from './images.js';
import { DAY_MS, tk } from './util.js';

// ── Texts from the client's designs (PDF 01 home, PDF 03 product page, PDF 20 admin) ─────────────

const STORE_INFO = {
  taglineBn:
    'খাঁটি মানের নিশ্চয়তা, প্রতিদিনের প্রয়োজনে। প্রাকৃতিক মশলা ও নিত্যপ্রয়োজনীয় খাদ্যপণ্য — আপনার বিশ্বস্ত অনলাইন শপ।',
  taglineEn:
    'Guaranteed purity for everyday needs. Natural spices and daily groceries — your trusted online shop.',
  // Placeholders, as in the design: the client supplies the real contact details.
  hotline: '09600-000000',
  whatsapp: '01700-000000',
  email: 'support@armart.example',
  addressBn: 'ঠিকানা এখানে বসবে',
  addressEn: 'Address goes here',
  socialLinks: SocialLinksSchema.parse([
    { platform: 'facebook', url: 'https://www.facebook.com/' },
    { platform: 'linkedin', url: 'https://www.linkedin.com/' },
    { platform: 'youtube', url: 'https://www.youtube.com/' },
    { platform: 'whatsapp', url: 'https://wa.me/8801700000000' },
  ]),
  footerColumns: FooterColumnsSchema.parse([
    {
      titleBn: 'তথ্য',
      titleEn: 'Information',
      links: [
        { labelBn: 'আমাদের সম্পর্কে', labelEn: 'About us', href: '/about' },
        { labelBn: 'যোগাযোগ', labelEn: 'Contact', href: '/contact' },
        { labelBn: 'ব্লগ ও রেসিপি', labelEn: 'Blog & recipes', href: '/blog' },
        { labelBn: 'ক্যারিয়ার', labelEn: 'Careers', href: '/careers' },
      ],
    },
    {
      titleBn: 'শপ করুন',
      titleEn: 'Shop',
      links: [
        { labelBn: 'মশলা', labelEn: 'Spices', href: '/category/spices' },
        { labelBn: 'চাল ও ডাল', labelEn: 'Rice & lentils', href: '/category/rice-lentils' },
        { labelBn: 'তেল ও ঘি', labelEn: 'Oil & ghee', href: '/category/oil-ghee' },
        { labelBn: 'কম্বো অফার', labelEn: 'Combo offers', href: '/category/combo-offers' },
      ],
    },
    {
      titleBn: 'সহায়তা',
      titleEn: 'Help',
      links: [
        { labelBn: 'অর্ডার ট্র্যাক', labelEn: 'Track order', href: '/track-order' },
        { labelBn: 'রিটার্ন ও রিফান্ড', labelEn: 'Returns & refunds', href: '/returns' },
        { labelBn: 'ডেলিভারি নীতি', labelEn: 'Delivery policy', href: '/delivery-policy' },
        { labelBn: 'প্রাইভেসি পলিসি', labelEn: 'Privacy policy', href: '/privacy' },
      ],
    },
  ]),
  deliveryHighlights: DeliveryHighlightsSchema.parse([
    {
      icon: 'truck',
      titleBn: 'ঢাকার ভিতরে ৳৬০',
      titleEn: 'Inside Dhaka ৳60',
      textBn: '২৪ ঘণ্টায় ডেলিভারি',
      textEn: 'Delivery in 24 hours',
    },
    {
      icon: 'map-pin',
      titleBn: 'ঢাকার বাইরে ৳১২০',
      titleEn: 'Outside Dhaka ৳120',
      textBn: '২–৩ কার্যদিবস',
      textEn: '2–3 working days',
    },
    {
      icon: 'return',
      titleBn: 'সহজ রিটার্ন',
      titleEn: 'Easy returns',
      textBn: 'ক্ষতিগ্রস্ত পণ্য ৭ দিনে',
      textEn: 'Damaged items within 7 days',
    },
    {
      icon: 'shield',
      titleBn: 'ক্যাশ অন ডেলিভারি',
      titleEn: 'Cash on delivery',
      textBn: 'হাতে পেয়ে মূল্য পরিশোধ',
      textEn: 'Pay when you receive it',
    },
  ]),
};

const ANNOUNCEMENT = {
  textBn: 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি · ঢাকায় ২৪ ঘণ্টায় ডেলিভারি',
  textEn: 'Cash on delivery across Bangladesh · 24-hour delivery in Dhaka',
};

/** PDF 20: an active scheduled slide, an always-on slide and a scheduled (future) slide. */
const HERO_SLIDES = [
  {
    headlineBn: 'খাঁটি মশলা, প্রতিদিনের রান্নায়',
    headlineEn: 'Pure spices for everyday cooking',
    subtitleBn:
      'বাছাই করা কাঁচামাল থেকে তৈরি, কোনো কেমিক্যাল নেই। এখন অর্ডারে ঢাকায় ২৪ ঘণ্টায় ডেলিভারি।',
    subtitleEn:
      'Made from hand-picked raw materials, no chemicals. Order now for 24-hour delivery in Dhaka.',
    ctaLabelBn: 'এখনই কিনুন',
    ctaLabelEn: 'Shop now',
    linkUrl: '/category/spices',
    image: 'hero-pure-spices',
    schedule: { startDays: -2, endDays: 28 },
  },
  {
    headlineBn: 'গরম মশলা — বিরিয়ানি স্পেশাল',
    headlineEn: 'Garam masala — biryani special',
    subtitleBn: 'এলাচ, দারুচিনি আর লবঙ্গের নিখুঁত মিশ্রণে বিরিয়ানি হবে আরও সুস্বাদু।',
    subtitleEn: 'A perfect blend of cardamom, cinnamon and cloves for a tastier biryani.',
    ctaLabelBn: 'এখনই কিনুন',
    ctaLabelEn: 'Shop now',
    linkUrl: '/product/garam-masala',
    image: 'hero-biryani-special',
    schedule: null,
  },
  {
    headlineBn: 'জিরা গুঁড়া ১৫% ছাড়',
    headlineEn: '15% off cumin powder',
    subtitleBn: 'সীমিত সময়ের অফার — স্টক থাকা পর্যন্ত।',
    subtitleEn: 'Limited-time offer, while stocks last.',
    ctaLabelBn: 'অফার দেখুন',
    ctaLabelEn: 'See offers',
    linkUrl: '/offers',
    image: 'hero-cumin-offer',
    schedule: { startDays: 2, endDays: 9 },
  },
];

const SECTION_SETTINGS: Partial<Record<HomeSectionKey, object>> = {
  HERO: HeroSettingsSchema.parse({
    promoTiles: [
      {
        imagePath: sampleImage('banners', 'promo-cumin.jpg'),
        linkUrl: '/product/cumin-powder',
        altBn: 'জিরা গুঁড়া',
        altEn: 'Cumin powder',
      },
      {
        imagePath: sampleImage('banners', 'promo-coriander.jpg'),
        linkUrl: '/product/coriander-powder',
        altBn: 'ধনিয়া গুঁড়া',
        altEn: 'Coriander powder',
      },
    ],
  }),
  TRUST_STRIP: TrustStripSettingsSchema.parse({
    badges: [
      {
        icon: 'leaf',
        titleBn: '১০০% প্রাকৃতিক',
        titleEn: '100% natural',
        textBn: 'বাছাই করা কাঁচামাল',
        textEn: 'Hand-picked raw materials',
      },
      {
        icon: 'flask-off',
        titleBn: 'কোনো কেমিক্যাল নেই',
        titleEn: 'No chemicals',
        textBn: 'রং বা প্রিজারভেটিভ ছাড়া',
        textEn: 'No colours or preservatives',
      },
      {
        icon: 'shield',
        titleBn: 'নিরাপদ ও বিশ্বস্ত',
        titleEn: 'Safe & trusted',
        textBn: 'স্বাস্থ্যসম্মত প্যাকেজিং',
        textEn: 'Hygienic packaging',
      },
      {
        icon: 'truck',
        titleBn: 'দ্রুত ডেলিভারি',
        titleEn: 'Fast delivery',
        textBn: 'সারা দেশে ক্যাশ অন ডেলিভারি',
        textEn: 'Cash on delivery nationwide',
      },
    ],
  }),
  CATEGORIES: CategoriesSettingsSchema.parse({
    tiles: [
      { categorySlug: 'spices' },
      { categorySlug: 'ground-spices' },
      { categorySlug: 'rice-lentils' },
      { categorySlug: 'oil-ghee' },
      { categorySlug: 'honey' },
      { categorySlug: 'dates' },
      { categorySlug: 'nuts-seeds' },
      { categorySlug: 'pickles' },
      { categorySlug: 'tea-drinks' },
      { categorySlug: 'combo-offers' },
      { categorySlug: 'organic' },
      { labelBn: 'অফার জোন', labelEn: 'Offer zone', icon: 'tag', linkUrl: '/offers' },
    ],
  }),
  BRAND_BANNER: BrandBannerSettingsSchema.parse({
    banner: {
      headlineBn: 'খাঁটি মানের নিশ্চয়তা, প্রতিদিনের প্রয়োজনে',
      headlineEn: 'Guaranteed purity for everyday needs',
      textBn: 'যেকোনো ৳১,০০০+ অর্ডারে সারা দেশে ফ্রি ডেলিভারি।',
      textEn: 'Free delivery nationwide on orders over ৳1,000.',
      ctaLabelBn: 'এখনই অর্ডার করুন',
      ctaLabelEn: 'Order now',
      linkUrl: '/offers',
      imagePaths: [
        'chili-powder.jpg',
        'coriander-powder.jpg',
        'cumin-powder.jpg',
        'garam-masala.jpg',
      ].map((f) => sampleImage('products', f)),
    },
  }),
};

/** Flash sale items: SKU (default variants), sale price in Taka, quantity offered, sold. */
const FLASH_SALE_ITEMS = [
  { sku: 'AM-SP-004', salePrice: 299, quantityLimit: 100, soldCount: 65 },
  { sku: 'AM-SP-001', salePrice: 165, quantityLimit: 120, soldCount: 78 },
  { sku: 'AM-SP-003', salePrice: 239, quantityLimit: 20, soldCount: 12 },
  { sku: 'AM-SP-002', salePrice: 125, quantityLimit: 100, soldCount: 40 },
];

const TESTIMONIALS = [
  {
    quoteBn: 'মরিচ গুঁড়ার রং আর ঝাল দুটোই একদম খাঁটি। প্যাকেজিংও খুব সুন্দর।',
    quoteEn: 'The chili powder’s colour and heat are completely genuine. Lovely packaging too.',
    authorName: 'রাহিমা আক্তার',
    locationBn: 'গৃহিণী, ঢাকা',
    locationEn: 'Homemaker, Dhaka',
  },
  {
    quoteBn: 'অর্ডারের পরদিনই পেয়েছি। ক্যাশ অন ডেলিভারি থাকায় নিশ্চিন্তে নিতে পেরেছি।',
    quoteEn: 'Arrived the day after I ordered. Cash on delivery made it worry-free.',
    authorName: 'তানভীর হাসান',
    locationBn: 'ব্যাংকার, ফেনী',
    locationEn: 'Banker, Feni',
  },
  {
    quoteBn: 'গরম মশলার ঘ্রাণ অসাধারণ — বিরিয়ানিতে পার্থক্য বোঝা যায়।',
    quoteEn: 'The garam masala smells amazing — you can taste the difference in biryani.',
    authorName: 'নুসরাত জাহান',
    locationBn: 'শিক্ষিকা, চট্টগ্রাম',
    locationEn: 'Teacher, Chattogram',
  },
];

/**
 * Sample storefront content. Fills store info, the announcement and section settings only while
 * they are empty, and creates missing slides/testimonials, so admin edits are kept.
 * The sample hero schedule and flash sale window are moved relative to "now" on every run, so a
 * development database always has a running sale and one scheduled slide.
 */
export async function seedSampleContent(prisma: PrismaClient): Promise<void> {
  const now = Date.now();

  const info = await prisma.storeInfo.findUniqueOrThrow({ where: { id: 1 } });
  if (info.hotline === null) await prisma.storeInfo.update({ where: { id: 1 }, data: STORE_INFO });

  const bar = await prisma.announcementBar.findUniqueOrThrow({ where: { id: 1 } });
  if (bar.textBn === null)
    await prisma.announcementBar.update({ where: { id: 1 }, data: ANNOUNCEMENT });

  for (const [index, s] of HERO_SLIDES.entries()) {
    const schedule = s.schedule
      ? {
          startsAt: new Date(now + s.schedule.startDays * DAY_MS),
          endsAt: new Date(now + s.schedule.endDays * DAY_MS),
        }
      : { startsAt: null, endsAt: null };
    const existing = await prisma.heroSlide.findFirst({
      where: { headlineEn: s.headlineEn },
      select: { id: true },
    });
    if (existing) {
      await prisma.heroSlide.update({ where: { id: existing.id }, data: schedule });
      continue;
    }
    const {
      image,
      headlineBn,
      headlineEn,
      subtitleBn,
      subtitleEn,
      ctaLabelBn,
      ctaLabelEn,
      linkUrl,
    } = s;
    await prisma.heroSlide.create({
      data: {
        ...{ headlineBn, headlineEn, subtitleBn, subtitleEn, ctaLabelBn, ctaLabelEn, linkUrl },
        ...schedule,
        desktopImagePath: sampleImage('banners', `${image}-desktop.jpg`),
        mobileImagePath: sampleImage('banners', `${image}-mobile.jpg`),
        sortOrder: index + 1,
      },
    });
  }

  for (const [key, settings] of Object.entries(SECTION_SETTINGS)) {
    await prisma.homeSection.updateMany({
      where: { key: key as HomeSectionKey, settings: { equals: Prisma.AnyNull } },
      data: { settings },
    });
  }

  // Flash sale: ends 2 days 14 hours from now (the countdown in PDF 01).
  const window = {
    startsAt: new Date(now - 2 * 60 * 60 * 1000),
    endsAt: new Date(now + (2 * 24 + 14) * 60 * 60 * 1000),
  };
  const sale =
    (await prisma.flashSale.findFirst({ where: { titleEn: 'Flash sale' } })) ??
    (await prisma.flashSale.create({
      data: { titleBn: 'ফ্ল্যাশ সেল', titleEn: 'Flash sale', ...window },
    }));
  await prisma.flashSale.update({ where: { id: sale.id }, data: { ...window, isActive: true } });
  for (const [index, item] of FLASH_SALE_ITEMS.entries()) {
    const variant = await prisma.productVariant.findUnique({
      where: { sku: item.sku },
      select: { id: true },
    });
    if (!variant)
      throw new Error(`Flash sale: variant ${item.sku} not found (run the catalog step first)`);
    await prisma.flashSaleItem.upsert({
      where: { flashSaleId_variantId: { flashSaleId: sale.id, variantId: variant.id } },
      create: {
        flashSaleId: sale.id,
        variantId: variant.id,
        salePrice: tk(item.salePrice),
        quantityLimit: item.quantityLimit,
        soldCount: item.soldCount,
        sortOrder: index,
      },
      update: {},
    });
  }

  for (const [index, t] of TESTIMONIALS.entries()) {
    if (
      await prisma.testimonial.findFirst({
        where: { authorName: t.authorName },
        select: { id: true },
      })
    )
      continue;
    await prisma.testimonial.create({ data: { ...t, rating: 5, sortOrder: index + 1 } });
  }
}
