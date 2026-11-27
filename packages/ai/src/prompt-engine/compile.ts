import { createHash } from 'node:crypto';
import type {
  GenerationSpec,
  ImageAspect,
  ImageOutput,
  ImageRole,
  ProviderFeatures,
  RoomReadingV3,
} from '@tatva/contracts';
import type {
  CompilerFragments,
  CompilerFragmentsV3,
  CompilerFragmentsV4,
  CompilerFragmentsV5,
  CompilerFragmentsV6,
  CompilerFragmentsV7,
  CompilerFragmentsV8,
  CompilerFragmentsV9,
  CompilerFragmentsV10,
  CompilerFragmentsV11,
  CompilerFragmentsV12,
} from './fragments';
import { referenceImageRoles } from './sections-v4';
import type { SectionId } from './sections';
import { compileV1, type V1Input } from './versions/v1';
import { compileV2, type CompileWarning } from './versions/v2';
import { compileV3, type SectionIdV3 } from './versions/v3';
import { compileV4 } from './versions/v4';
import { compileV5 } from './versions/v5';
import { compileV6 } from './versions/v6';
import { compileV7 } from './versions/v7';
import { compileV8 } from './versions/v8';
import { compileV9 } from './versions/v9';
import { compileV10 } from './versions/v10';
import { compileV11 } from './versions/v11';
import { compileV12, type SectionIdV12 } from './versions/v12';

export type { CompileWarning } from './versions/v2';

export interface CompileOptions {
  compilerVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
  /**
   * Version 3 needs the c3 map (`CompilerFragmentsV3`), version 4 the c4 map, version 5 the c5 map,
   * version 6 the c6 map, version 7 the c7 map, version 8 the c8 map, version 9 the c9 map, version 10 the c10 map,
   * version 11 the c11 map, version 12 the c12 map.
   */
  fragments:
    | CompilerFragments
    | CompilerFragmentsV3
    | CompilerFragmentsV4
    | CompilerFragmentsV5
    | CompilerFragmentsV6
    | CompilerFragmentsV7
    | CompilerFragmentsV8
    | CompilerFragmentsV9
    | CompilerFragmentsV10
    | CompilerFragmentsV11
    | CompilerFragmentsV12;
  /** RR-5, compiler 6 to 12 only: what the member asked in the chat to keep unchanged. */
  keepList?: readonly string[] | null;
  /**
   * T2 lock elements, compiler 12 only: the elements kept exactly from the chosen design (the
   * run's first picture). Earlier compilers ignore it.
   */
  locks?: readonly string[] | null;
  /** 1-based concept index. */
  concept: number;
  roomFacts?: RoomReadingV3 | null;
  /** The adapter name, for the provider format fragment (`gemini`, `openai-image`, `fake`). */
  provider?: string;
  styleName?: string | null;
  promptMax?: number;
  /** Catalogue product photos sent after the room photo. */
  productCount?: number;
  /** The room photo's size, for the output aspect in strict and flexible. */
  input?: { width: number; height: number };
  /**
   * AIA-4: the long edge the output asks for (`ai.workspace.output_long_edge`), capped by the
   * adapter's `max_long_edge`. Absent: 1024, the size every run asked for before AIA-4. Any
   * compiler; it changes the output size only, never the instruction.
   */
  outputLongEdge?: number;
  /** Compiler v1 only: the old redesign request fields (byte-identical to `redesignInstruction`). */
  legacy?: V1Input;
}

export interface CompileResult {
  instruction: string;
  imageRoles: ImageRole[];
  sections: { id: SectionId | SectionIdV3 | SectionIdV12; text: string }[];
  instruction_hash: string;
  compiler_version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
  warnings: CompileWarning[];
  /** The output the request asks for (strict and flexible keep the input aspect). */
  output?: ImageOutput;
}

const ASPECTS: { a: ImageAspect; r: number }[] = [
  { a: '1:1', r: 1 },
  { a: '4:3', r: 4 / 3 },
  { a: '3:4', r: 3 / 4 },
  { a: '3:2', r: 3 / 2 },
  { a: '2:3', r: 2 / 3 },
  { a: '16:9', r: 16 / 9 },
  { a: '9:16', r: 9 / 16 },
];

/** ARD 12: the width over height of a named aspect (null for `auto` or an unknown name). */
export function aspectRatioOf(aspect: string | undefined): number | null {
  return ASPECTS.find((x) => x.a === aspect)?.r ?? null;
}

/** The supported aspect nearest the photo's own shape. */
export function nearestAspect(
  width: number,
  height: number,
  allowed: readonly string[],
): ImageAspect | null {
  const ratio = width / height;
  const options = ASPECTS.filter((x) => allowed.includes(x.a));
  if (options.length === 0) return null;
  return options.reduce((best, x) =>
    Math.abs(Math.log(x.r / ratio)) < Math.abs(Math.log(best.r / ratio)) ? x : best,
  ).a;
}

export function instructionHash(instruction: string, roles: readonly ImageRole[]): string {
  return createHash('sha256')
    .update(`${instruction}\n${roles.join(',')}`)
    .digest('hex');
}

/**
 * AIA-4: the output long edge. The asked size (default 1024, the size before AIA-4) is capped by the
 * adapter's `max_long_edge` and never below 512.
 */
export function outputLongEdge(features: ProviderFeatures, asked?: number): number {
  const want = asked && Number.isInteger(asked) && asked > 0 ? asked : 1024;
  return Math.min(want, Math.max(512, features.max_long_edge || 1024));
}

/**
 * ARD 06 (D-ARD-11): compiles one concept's provider instruction from a stored `GenerationSpec`.
 * No I/O. Version 1 is the old redesign instruction; version 2 joins the eight sections.
 */
export function compile(
  spec: GenerationSpec,
  features: ProviderFeatures,
  opts: CompileOptions,
): CompileResult {
  const products = Math.max(0, Math.min(opts.productCount ?? 0, features.max_refs));
  // ARD 08: v4 sends the member references after the products, in role order, while the adapter
  // takes more pictures and never trains on inputs (D-ARD-09).
  const refRoles = opts.compilerVersion >= 4 ? referenceImageRoles(spec, features, products) : [];
  const imageRoles: ImageRole[] = [
    'room',
    ...Array.from({ length: products }, () => 'product' as const),
    ...refRoles,
  ];
  if (opts.compilerVersion === 1) {
    const instruction = compileV1(
      opts.legacy ?? {
        description: spec.prompt_text,
        style_name: opts.styleName ?? null,
        budget: null,
        keep: [],
        area: null,
      },
    );
    return {
      instruction,
      imageRoles,
      sections: [{ id: 'system_rules', text: instruction }],
      instruction_hash: instructionHash(instruction, imageRoles),
      compiler_version: 1,
      warnings: [],
    };
  }
  const common = {
    concept: opts.concept,
    roomFacts: opts.roomFacts ?? null,
    provider: opts.provider ?? 'fake',
    styleName: opts.styleName ?? null,
    promptMax: opts.promptMax,
    productCount: products,
  };
  const {
    sections,
    warnings,
  }: { sections: CompileResult['sections']; warnings: CompileWarning[] } =
    opts.compilerVersion === 12
      ? compileV12(spec, features, {
          ...common,
          fragments: opts.fragments as CompilerFragmentsV12,
          referenceRoles: refRoles,
          keepList: opts.keepList ?? null,
          locks: opts.locks ?? null,
        })
      : opts.compilerVersion === 11
        ? compileV11(spec, features, {
            ...common,
            fragments: opts.fragments as CompilerFragmentsV11,
            referenceRoles: refRoles,
            keepList: opts.keepList ?? null,
          })
        : opts.compilerVersion === 10
          ? compileV10(spec, features, {
              ...common,
              fragments: opts.fragments as CompilerFragmentsV10,
              referenceRoles: refRoles,
              keepList: opts.keepList ?? null,
            })
          : opts.compilerVersion === 9
            ? compileV9(spec, features, {
                ...common,
                fragments: opts.fragments as CompilerFragmentsV9,
                referenceRoles: refRoles,
                keepList: opts.keepList ?? null,
              })
            : opts.compilerVersion === 8
              ? compileV8(spec, features, {
                  ...common,
                  fragments: opts.fragments as CompilerFragmentsV8,
                  referenceRoles: refRoles,
                  keepList: opts.keepList ?? null,
                })
              : opts.compilerVersion === 7
                ? compileV7(spec, features, {
                    ...common,
                    fragments: opts.fragments as CompilerFragmentsV7,
                    referenceRoles: refRoles,
                    keepList: opts.keepList ?? null,
                  })
                : opts.compilerVersion === 6
                  ? compileV6(spec, features, {
                      ...common,
                      fragments: opts.fragments as CompilerFragmentsV6,
                      referenceRoles: refRoles,
                      keepList: opts.keepList ?? null,
                    })
                  : opts.compilerVersion === 5
                    ? compileV5(spec, features, {
                        ...common,
                        fragments: opts.fragments as CompilerFragmentsV5,
                        referenceRoles: refRoles,
                      })
                    : opts.compilerVersion === 4
                      ? compileV4(spec, features, {
                          ...common,
                          fragments: opts.fragments as CompilerFragmentsV4,
                          referenceRoles: refRoles,
                        })
                      : opts.compilerVersion === 3
                        ? compileV3(spec, features, {
                            ...common,
                            fragments: opts.fragments as CompilerFragmentsV3,
                          })
                        : compileV2(spec, features, { ...common, fragments: opts.fragments });
  const instruction = sections
    .map((s) => s.text)
    .filter(Boolean)
    .join(' ');
  let output: ImageOutput | undefined;
  const longEdge = outputLongEdge(features, opts.outputLongEdge);
  if (spec.preservation !== 'conceptual' && opts.input && features.aspects.length > 0) {
    const aspect = nearestAspect(opts.input.width, opts.input.height, features.aspects);
    if (aspect) output = { aspect, long_edge: longEdge };
  } else if (features.aspects.includes('auto')) {
    output = { aspect: 'auto', long_edge: longEdge };
  }
  return {
    instruction,
    imageRoles,
    sections,
    instruction_hash: instructionHash(instruction, imageRoles),
    compiler_version: opts.compilerVersion,
    warnings,
    ...(output ? { output } : {}),
  };
}
