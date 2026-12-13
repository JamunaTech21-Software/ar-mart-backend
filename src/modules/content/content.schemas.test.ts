import { describe, expect, it } from 'vitest';

import {
  BrandBannerSettingsSchema,
  DeliveryHighlightsSchema,
  FooterColumnsSchema,
  HeroSettingsSchema,
  LinkSchema,
  SocialLinksSchema,
  TrustStripSettingsSchema,
  UploadPathSchema,
} from './content.schemas.js';

describe('content JSON schemas', () => {
  it('links: site paths and http(s) URLs only', () => {
    for (const ok of [
      '/category/spices',
      '/offers',
      'https://facebook.com/armart',
      'http://x.test/a',
    ]) {
      expect(LinkSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of [
      'javascript:alert(1)',
      '//evil.test',
      'category/spices',
      'data:text/html,x',
      '',
    ]) {
      expect(LinkSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('upload paths: only paths the uploads API produces', () => {
    expect(UploadPathSchema.safeParse('banners/2026/12/3f1c.jpg').success).toBe(true);
    for (const bad of [
      '../etc/passwd.jpg',
      'banners/../../x.jpg',
      'https://x.test/a.jpg',
      'banners/a.svg',
      'other/a.jpg',
    ]) {
      expect(UploadPathSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('store info JSON: social links, footer columns, delivery highlights', () => {
    expect(
      SocialLinksSchema.safeParse([{ platform: 'facebook', url: 'https://facebook.com/armart' }])
        .success,
    ).toBe(true);
    expect(
      SocialLinksSchema.safeParse([{ platform: 'myspace', url: 'https://x.test' }]).success,
    ).toBe(false);
    expect(
      SocialLinksSchema.safeParse([{ platform: 'facebook', url: 'javascript:alert(1)' }]).success,
    ).toBe(false);
    expect(
      FooterColumnsSchema.safeParse([
        {
          titleBn: 'সহায়তা',
          titleEn: 'Help',
          links: [{ labelBn: 'অর্ডার ট্র্যাক', labelEn: 'Track order', href: '/track-order' }],
        },
      ]).success,
    ).toBe(true);
    expect(
      DeliveryHighlightsSchema.safeParse([
        {
          icon: 'truck',
          titleBn: 'ঢাকার ভিতরে ৳৬০',
          titleEn: 'Inside Dhaka ৳60',
          textBn: '২৪ ঘণ্টায় ডেলিভারি',
          textEn: 'Delivery in 24 hours',
        },
      ]).success,
    ).toBe(true);
    expect(
      DeliveryHighlightsSchema.safeParse([
        { icon: 'truck', titleBn: '', titleEn: 'x', textBn: 'x', textEn: 'x' },
      ]).success,
    ).toBe(false);
  });

  it('home section settings: promo tiles, trust badges, brand banner', () => {
    expect(
      HeroSettingsSchema.safeParse({
        promoTiles: [
          {
            imagePath: 'banners/2026/12/a.webp',
            linkUrl: '/category/spices',
            altBn: 'জিরা',
            altEn: 'Cumin',
          },
        ],
      }).success,
    ).toBe(true);
    expect(TrustStripSettingsSchema.safeParse({ badges: [] }).success).toBe(true);
    expect(TrustStripSettingsSchema.safeParse({}).success).toBe(false);
    expect(
      BrandBannerSettingsSchema.safeParse({
        banner: {
          headlineBn: 'খাঁটি মানের নিশ্চয়তা',
          headlineEn: 'Guaranteed purity',
          ctaLabelBn: 'এখনই অর্ডার করুন',
          ctaLabelEn: 'Order now',
          linkUrl: '/offers',
          imagePaths: ['banners/2026/12/b.png'],
        },
      }).success,
    ).toBe(true);
  });
});
