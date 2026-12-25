import { nativeInputImagePaths } from '../../../src/task-input/node.ts';

export type CodexUserInput =
  | { type: 'text'; text: string; text_elements: [] }
  | { type: 'localImage'; path: string };

export function codexTurnInput(jobText: string, inputDir?: string): CodexUserInput[] {
  const images = inputDir === undefined ? [] : nativeInputImagePaths(inputDir);
  return [
    { type: 'text', text: jobText, text_elements: [] },
    ...images.map((path) => ({ type: 'localImage' as const, path })),
  ];
}

export function codexImageArgs(inputDir?: string): string[] {
  const images = inputDir === undefined ? [] : nativeInputImagePaths(inputDir);
  return images.flatMap((path) => ['--image', path]);
}
