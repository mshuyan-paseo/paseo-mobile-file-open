export const FILE_EXTENSIONS = [
  'wav','mp3','m4a','aac','flac','ogg','opus','aiff','aif','wma',
  'mp4','mov','m4v','webm','mkv','avi','mpg','mpeg','wmv','3gp',
  'pdf','doc','docx','xls','xlsx','ppt','pptx','odt','ods','odp',
  'pages','numbers','key','epub','mobi','zip','7z','rar','tar','gz',
  'heic','heif','tif','tiff','psd','blend','glb','gltf','stl','bin',
];

export function audioMime(extension: string): string | null {
  const ext = extension.toLowerCase().replace(/^\./, '');
  const types:Record<string,string>={
    wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',
    flac:'audio/flac',aif:'audio/aiff',aiff:'audio/aiff',ogg:'audio/ogg',opus:'audio/ogg',
  };
  return types[ext]??null;
}

export function previewKind(extension:string):'video'|'pdf'|'image'|'document'|null{
  const ext=extension.toLowerCase().replace(/^\./,'');
  if(['mp4','mov','m4v','webm','mkv','avi','mpg','mpeg','wmv','3gp'].includes(ext))return 'video';
  if(ext==='pdf')return 'pdf';
  if(['heic','heif','tif','tiff','psd'].includes(ext))return 'image';
  if(['doc','docx','xls','xlsx','ppt','pptx','odt','ods','odp','pages','numbers','key'].includes(ext))return 'document';
  return null;
}

export async function previewLocalFile(file:{url():Promise<string>}):Promise<string>{
  const url=await file.url();
  if(!url.startsWith('file://')&&!url.startsWith('blob:')){
    throw new Error('没有取得此设备上的预览文件，请重新打开后重试。');
  }
  return url;
}

export function toBase64(bytes: Uint8Array): string {
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chunks: string[]=[];
  let chunk='';
  for(let i=0;i<bytes.length;i+=3){
    const a=bytes[i]!, b=bytes[i+1]??0, c=bytes[i+2]??0;
    chunk+=alphabet[a>>2]!+alphabet[((a&3)<<4)|(b>>4)]!+
      (i+1<bytes.length?alphabet[((b&15)<<2)|(c>>6)]!:'=')+
      (i+2<bytes.length?alphabet[c&63]!:'=');
    if(chunk.length>=16384){chunks.push(chunk);chunk='';}
  }
  chunks.push(chunk);
  return chunks.join('');
}

type LocalFile = { name:string; url():Promise<string> };
type Share = (content:{url:string;title:string},options:{subject:string})=>Promise<unknown>;

export async function shareOnIOS(file:LocalFile,share:Share):Promise<unknown>{
  const url=await file.url();
  if(!url.startsWith('file://')){
    throw new Error('没有取得此设备上的文件，请重新打开后重试。');
  }
  return share({url,title:file.name},{subject:file.name});
}
