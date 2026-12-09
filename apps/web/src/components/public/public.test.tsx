import { RoomType } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ACTION, firstName } from './copy';
import { ActionBar, ActionCard } from './OpenInApp';
import { ProfileHeader } from './ProfileHeader';
import { ProfileLoadFailed, ProfileNotAvailable } from './ProfileNotAvailable';
import { GALLERY_FOLDED, ProjectGallery } from './ProjectGallery';
import { SAMPLE_IMAGES, SAMPLE_PROFILE } from './samples';
import { StoreBadges } from './StoreBadges';
import { VerificationSection } from './VerificationSection';
import { projectSummaryMeta, WorkGrid } from './WorkGrid';

const html = (ui: ReactElement) => renderToStaticMarkup(ui);
const NO_STORES = { appStore: null, googlePlay: null };
const STORES = {
  appStore: 'https://apps.apple.com/app/x',
  googlePlay: 'https://play.google.com/x',
};
const text = (s: string) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

describe('ProfileHeader (WEB-PROFILE identity)', () => {
  it('has one h1, the Verified pill, the verified line linking to the section, and the facts', () => {
    const out = html(<ProfileHeader profile={SAMPLE_PROFILE} />);
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(out).toContain('>Sample Studio</h1>');
    expect(out).toContain('Sample Studio Interiors');
    expect(out).toContain('href="#verified"');
    expect(text(out)).toContain('Verified by Tatva: identity and business checked, Sep 2026');
    for (const s of [
      'Category',
      'Interior Designer',
      'Carpenter',
      'Works in',
      'DLF Phase 2, Sector 56',
      '12 years',
      'Team of 6',
    ])
      expect(text(out)).toContain(s);
  });

  it("shows the professional's own approved photo, and initials when the cover is a project's (MVP-T5)", () => {
    const own = {
      file_id: '00000000-0000-4000-8000-000000000a01',
      url: 'https://img.test/own.jpg',
      width: 800,
      height: 800,
      alt: 'Work by Sample Studio',
    };
    const withPhoto = html(<ProfileHeader profile={{ ...SAMPLE_PROFILE, cover: own }} />);
    expect(withPhoto).toContain('src="https://img.test/own.jpg"');
    expect(withPhoto).toContain('alt=""');
    const work = { ...own, file_id: '00000000-0000-4000-8000-000000000b01' };
    const [first, ...rest] = SAMPLE_PROFILE.projects;
    const fallback = html(
      <ProfileHeader
        profile={{
          ...SAMPLE_PROFILE,
          cover: work,
          projects: [{ ...first!, cover: work }, ...rest],
        }}
      />,
    );
    expect(fallback).not.toContain('<img');
    expect(fallback).toContain('>SS</span>');
    expect(html(<ProfileHeader profile={SAMPLE_PROFILE} />)).not.toContain('<img');
  });

  it('labels a staging sample professional and only a sample (D-FO-01)', () => {
    const label = 'title="Sample profile for testing. Not a real professional."';
    expect(html(<ProfileHeader profile={SAMPLE_PROFILE} />)).not.toContain(label);
    const out = html(<ProfileHeader profile={{ ...SAMPLE_PROFILE, is_sample: true }} />);
    expect(out).toContain(label);
    expect(out).toContain('>Sample</span>');
  });

  it('leaves out optional facts with their labels, never "Not provided"', () => {
    const out = text(
      html(
        <ProfileHeader
          profile={{
            ...SAMPLE_PROFILE,
            business_name: null,
            team_size: null,
            years_experience: null,
            categories: [SAMPLE_PROFILE.primary_category],
          }}
        />,
      ),
    );
    for (const s of ['Team', 'Experience', 'Carpenter', 'Not provided'])
      expect(out).not.toContain(s);
  });
});

describe('VerificationSection', () => {
  it('lists the checks with dates, the limit and the ordering rule, and never a number', () => {
    const out = text(html(<VerificationSection verification={SAMPLE_PROFILE.verification} />));
    for (const s of [
      'What Tatva verified',
      'Government photo ID',
      'Business proof (GST certificate)',
      'Two references',
      'Checked on Tue 8 Sep 2026',
      'Checked Sep 2026',
      "What this doesn't mean",
      'Verification is not a guarantee of work quality.',
      'How results are ordered',
      'No one can pay to appear higher.',
    ])
      expect(out).toContain(s);
    expect(out).not.toMatch(/\d{6,}|GSTIN/);
  });
});

describe('WorkGrid', () => {
  it('links each project, says its room and photos, and tags Tatva AI edits', () => {
    const out = html(
      <WorkGrid
        projects={SAMPLE_PROFILE.projects}
        hrefFor={(id) => `/professionals/sample-studio/work/${id}`}
      />,
    );
    expect(out).toContain(
      'href="/professionals/sample-studio/work/00000000-0000-4000-8000-000000000050"',
    );
    expect(text(out)).toContain('Kitchen · 8 photos');
    expect(text(out)).toContain('Living room · 1 photo');
    expect(out.match(/AI-edited/g)).toHaveLength(1);
    expect(out).toContain('Edited or created with AI, as declared by the professional');
    expect(projectSummaryMeta({ room_type: null, image_count: 3 })).toBe('3 photos');
  });
  it('keeps the section when nothing is public', () => {
    expect(text(html(<WorkGrid projects={[]} hrefFor={String} />))).toContain(
      'No work to show right now.',
    );
  });
});

describe('ProjectGallery', () => {
  it('shows six, folds the rest into a details element, and labels pairs and alt text', () => {
    const out = html(<ProjectGallery images={SAMPLE_IMAGES} title="Compact kitchen" />);
    expect(GALLERY_FOLDED).toBe(6);
    expect(out).toContain('<details');
    expect(out).toContain('Show all 8 photos');
    expect(out).toContain('alt="Photo 3 of 8, Compact kitchen"');
    expect(out).toContain('width="1600"');
    expect(text(out)).toContain('Before Tall storage around the door.');
    expect(text(out)).toContain('After');
  });
  it('has no disclosure for six or fewer', () => {
    expect(html(<ProjectGallery images={SAMPLE_IMAGES.slice(0, 6)} title="x" />)).not.toContain(
      '<details',
    );
  });
});

describe('ActionBar, ActionCard and StoreBadges', () => {
  it('the bar is an ordinary link with the caption', () => {
    const out = html(<ActionBar href="tatva://professionals/sample-studio" firstName="Sample" />);
    expect(out).toContain('href="tatva://professionals/sample-studio"');
    expect(text(out)).toContain("See Sample's work and message them in the app");
    expect(text(out)).toContain('Open in the app');
  });

  it('the card says how to message, and the desktop card drops the button with no QR', () => {
    const card = text(
      html(<ActionCard href="x" firstName="Sample" shareUrl="u" stores={NO_STORES} heading />),
    );
    expect(card).toContain('Contact in the app');
    expect(card).toContain('To message Sample, open Tatva on your phone.');
    expect(card).toContain('Open in the app');
    const desk = text(
      html(<ActionCard href="x" firstName="Sample" shareUrl="u" stores={NO_STORES} desktop />),
    );
    expect(desk).toContain(ACTION.desktop);
    expect(desk).not.toContain('Open in the app');
    expect(desk).not.toMatch(/QR|Scan/);
  });

  it('copy link is never server-rendered (script-off page)', () => {
    expect(
      html(<ActionCard href="x" firstName="S" shareUrl="u" stores={NO_STORES} />),
    ).not.toContain('Copy link');
  });

  it('store badges stay hidden until a store URL exists', () => {
    expect(html(<StoreBadges links={NO_STORES} />)).toBe('');
    const out = html(<StoreBadges links={STORES} />);
    expect(out).toContain(ACTION.appStore);
    expect(out).toContain(ACTION.googlePlay);
  });
});

describe('ProfileNotAvailable and ProfileLoadFailed', () => {
  it('one h1, one action, no reason', () => {
    const out = html(<ProfileNotAvailable websiteUrl="https://tatva.example" stores={NO_STORES} />);
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(text(out)).toContain("This professional isn't available on Tatva.");
    expect(text(out)).toContain('The profile may have been removed, or the link may be wrong.');
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(text(out)).not.toContain('Get the Tatva app');
    expect(text(html(<ProfileNotAvailable websiteUrl="w" stores={STORES} />))).toContain(
      'Get the Tatva app',
    );
  });
  it('the failure page offers one retry', () => {
    const out = text(html(<ProfileLoadFailed retryHref="/professionals/x" />));
    expect(out).toContain("We couldn't load this page");
    expect(out).toContain('Try again in a moment.');
  });
  it('first name is the first word', () => {
    expect(firstName('  Rohit Bansal ')).toBe('Rohit');
  });
});

describe('room labels (@tatva/core)', () => {
  it('names every contracts room type', () => {
    expect(Object.keys(ROOM_LABEL).sort()).toEqual([...RoomType.options].sort());
  });
});
