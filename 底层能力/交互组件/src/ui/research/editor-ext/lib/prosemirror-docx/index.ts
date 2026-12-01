// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
// MIT - https://github.com/curvenote/prosemirror-docx/
export type { SectionConfig, SerializationState } from './types';
export type {
  MarkSerializer,
  NodeSerializer,
  NodeSerializerAsync,
  Options,
  OptionsAsync,
} from './serializer';

export {
  DocxSerializerStateAsync,
  DocxSerializerAsync,
  DocxSerializerState,
  DocxSerializer,
  MAX_IMAGE_WIDTH,
} from './serializer';
export {
  defaultAsyncNodes,
  defaultMarks,
  pageNodeToDocxBuffer,
  type DocxImageResolver,
} from './schema';
export { writeDocx, createDocFromState, buildDoc } from './utils';
