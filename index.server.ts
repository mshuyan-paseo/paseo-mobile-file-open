import type { PluginServerContext } from '@getpaseo/plugin/server';
import { clientReady } from './shared/diagnostics';

export default function contribute(server:PluginServerContext){
  server.handle(clientReady,(capabilities)=>{
    console.log(JSON.stringify({event:'file-open-client-ready',...capabilities}));
    return {ok:true};
  });
  return ()=>{};
}
