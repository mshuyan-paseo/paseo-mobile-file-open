import type { ComponentProps } from 'react';
import type { PanelOperationsDeps } from '../client/panel-operations.ts';
import { FilePanel } from '../client/file-panel.tsx';

/**
 * R229 D-B4 type contract: Paseo 0.23.0 always supplies `playAudio`
 * (`PluginClientContext.playAudio` is a required method). The nullable legacy-host
 * shapes are not part of this plugin's contract anymore.
 */
// @ts-expect-error the 0.23.0 operations dependency is non-nullable
export const legacyNullableDeps: PanelOperationsDeps['playAudio'] = null;
// @ts-expect-error the 0.23.0 panel prop is non-nullable
export const legacyNullablePanel: ComponentProps<typeof FilePanel>['playAudio'] = null;

export const hostPlayAudio: PanelOperationsDeps['playAudio'] = async () => {};
export const panelPlayAudio: ComponentProps<typeof FilePanel>['playAudio'] = async () => {};
