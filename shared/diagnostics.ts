import { defineRpc } from '@getpaseo/plugin';
import { z } from 'zod';

export const clientReady=defineRpc({
  name:'file-open.client-ready',
  input:z.object({platform:z.string(),nativeShare:z.boolean(),filePanels:z.boolean(),audio:z.boolean()}),
  output:z.object({ok:z.boolean()}),
});
