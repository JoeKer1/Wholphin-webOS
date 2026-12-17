const {test}=require('node:test');
const assert=require('node:assert/strict');
const F=require('../platforms/firetv/playback.js');
const C=require('../webos/app/core.js');
test('HDR overrides remove formats without inventing decoder or display support',()=>{
 const hardware={videos:[{codec:'hevc',bitDepth:10,width:3840,height:2160,frameRate:60,bitrate:60000000}],audio:['aac'],videoRanges:['SDR','HDR10','HLG']};
 const movie=range=>({MediaStreams:[{Type:'Video',Codec:'hevc',VideoRangeType:range,BitDepth:10,DvProfile:8,DvBlSignalCompatibilityId:1}]});
 for(const [key,range] of [['hdr10','HDR10'],['hdr10plus','HDR10Plus'],['hlg','HLG'],['dolbyVision','DOVIWithHDR10']]) {
  assert.equal(F.policy(movie(range),{native:true},-1,hardware).native,true);
  const blocked=F.effectiveCapabilities(hardware,{[key]:'off'});
  assert.equal(F.policy(movie(range),{native:true},-1,blocked).native,false);
  const ranges=F.profile(blocked,C.profile(),movie(range)).CodecProfiles.find(v=>v.Codec==='hevc').Conditions.find(v=>v.Property==='VideoRangeType').Value.split('|');
  assert(!ranges.includes(range));
 }
 assert.deepEqual(F.effectiveCapabilities(hardware,{hdr10:'force-on'}).videoRanges,hardware.videoRanges,'Unknown values cannot force unsupported HDR');
 assert.equal(F.policy(movie('DOVIWithHDR10'),{native:true},-1,F.effectiveCapabilities({...hardware,videoRanges:['SDR']},{})).native,false);
 assert.equal(F.policy(movie('SDR'),{native:true},-1,F.effectiveCapabilities(hardware,{hdr10:'off',dolbyVision:'off',hlg:'off'})).native,true);
 assert.deepEqual(hardware.videoRanges,['SDR','HDR10','HLG']);
});
const caps={videos:[{codec:'h264',width:1920,height:1080,bitDepth:8,frameRate:60,bitrate:40000000,level:42},{codec:'hevc',width:3840,height:2160,bitDepth:10,frameRate:30,bitrate:60000000}],audio:['aac','mp3','ac3'],maxAudioChannels:6};
const source={Id:'source',MediaStreams:[{Type:'Video',Codec:'hevc',VideoRangeType:'SDR',BitDepth:10,Index:0},{Type:'Audio',Codec:'aac',Index:3},{Type:'Audio',Codec:'ac3',Index:8},{Type:'Subtitle',Codec:'ass',Index:15},{Type:'Subtitle',Codec:'srt',IsExternal:true,Index:22}]};
test('Fire TV direct-play policy requires a detected decoder and excludes HDR or unsupported subtitles',()=>{
 assert.equal(F.policy(source,{native:true},15,caps).native,true);
 assert.equal(F.policy(source,{native:false},15,caps).native,false);
 assert.equal(F.policy(source,{native:true},22,caps).native,true);
 assert.equal(F.policy(source,{native:true},-1,{}).native,false);
 const hdr=structuredClone(source);hdr.MediaStreams[0].VideoRangeType='HDR10';
 assert.equal(F.policy(hdr,{native:true},-1,caps).native,false);
 delete hdr.MediaStreams[0].VideoRangeType;
 assert.equal(F.policy(hdr,{native:true},-1,caps).native,false);
});
test('Fire TV profile advertises only detected codecs, bounded resolution and output channels with subtitle burn-in fallback',()=>{
 const p=F.profile(caps,C.profile());
 assert.equal(p.DirectPlayProfiles[0].VideoCodec,'h264,hevc');
 assert.equal(p.DirectPlayProfiles[0].AudioCodec,'aac,mp3,ac3');
 assert.ok(!JSON.stringify(p).includes('dts'));
 const hevc=p.CodecProfiles.find(c=>c.Codec==='hevc');
 assert.ok(hevc.Conditions.some(c=>c.Property==='Width'&&c.Value==='3840'));
 assert.ok(hevc.Conditions.some(c=>c.Property==='VideoRangeType'&&c.Value==='SDR'));
 assert.equal(p.TranscodingProfiles[0].MaxAudioChannels,'6');
 assert.ok(p.SubtitleProfiles.some(s=>s.Format==='ass'&&s.Method==='Embed'));
 assert.ok(p.SubtitleProfiles.some(s=>s.Format==='ass'&&s.Method==='Encode'));
 assert.equal(F.profile({...caps,audio:['aac'],maxAudioChannels:2},C.profile()).TranscodingProfiles[0].MaxAudioChannels,'2');
});
test('Native track selection converts server indices to embedded stream ordinals and disables native subtitles for web cues or transcoding',()=>{
 const selected={method:'DirectPlay',source:{Id:'source'}};
 assert.deepEqual(F.tracks(selected,source,8,15,null,true),{audio:1,subtitle:0});
 assert.deepEqual(F.tracks(selected,source,3,15,[],true),{audio:0,subtitle:-1});
 assert.deepEqual(F.tracks({...selected,method:'Transcode'},source,8,15,null,true),{audio:-1,subtitle:-1});
 assert.deepEqual(F.tracks(selected,source,3,-1,null,true),{audio:0,subtitle:-1});
 assert.deepEqual(F.tracks({...selected,source:{Id:'changed'}},source,3,15,null,true),{unavailable:true});
});
test('HDR10 and eight-channel decoded Opus direct play require display HDR and decoder support',()=>{
 const hdr=structuredClone(source);hdr.MediaStreams[0].VideoRangeType='HDR10';
 const hardware={...caps,audio:['opus','ac3'],audioChannels:{opus:8,ac3:6},videoRanges:['SDR','HDR10','HLG']};
 assert.equal(F.policy(hdr,{native:true},-1,hardware).native,true);
 const p=F.profile(hardware,C.profile());
 assert.ok(p.CodecProfiles.find(c=>c.Codec==='hevc').Conditions.some(c=>c.Property==='VideoRangeType'&&c.Value==='SDR|HDR10|HLG'));
 assert.equal(p.CodecProfiles.find(c=>c.Codec==='opus').Conditions[0].Value,'8');
 assert.equal(p.CodecProfiles.find(c=>c.Codec==='ac3').Conditions[0].Value,'6');
 hdr.MediaStreams[0].VideoRangeType='DOVI';
 assert.equal(F.policy(hdr,{native:true},-1,hardware).native,false);
});
test('External captions keep direct play and use server-relative authenticated subtitle URLs',()=>{
 const context={server:'https://media.test/jellyfin',itemId:'movie/id',token:'token&secret'};
 const t=F.tracks({method:'DirectPlay',source:{Id:'source'}},source,3,22,null,true,context);
 assert.equal(t.externalIndex,22);assert.equal(t.subtitle,-1);
 assert.equal(t.external[0].mime,'application/x-subrip');
 const url=new URL(t.external[0].url);
 assert.equal(url.origin,'https://media.test');assert.equal(url.pathname,'/jellyfin/Videos/movie%2Fid/source/Subtitles/22/Stream.srt');
 assert.equal(url.searchParams.get('api_key'),'token&secret');
 const bad=structuredClone(source);bad.MediaStreams.find(s=>s.Index===22).Codec='pgssub';
 assert.equal(F.policy(bad,{native:true},22,caps).native,false);
 const p=F.profile(caps,C.profile());assert.ok(p.SubtitleProfiles.some(s=>s.Format==='ass'&&s.Method==='External'));
});
test('DV profile 8 HDR10 base layer stays direct-playable without advertising generic Dolby Vision support',()=>{
 const hardware={...caps,videoRanges:['SDR','HDR10','HLG']};
 const movie=structuredClone(source),video=movie.MediaStreams[0];
 Object.assign(video,{VideoRangeType:'DOVIWithHDR10Plus',DvProfile:8,DvBlSignalCompatibilityId:1,Width:3840,Height:2024,Profile:'Main 10'});
 assert.equal(F.policy(movie,{native:true},-1,hardware).native,true);
 const ranges=(m,h=hardware)=>F.profile(h,C.profile(),m).CodecProfiles.find(c=>c.Codec==='hevc').Conditions.find(c=>c.Property==='VideoRangeType').Value.split('|');
 assert.ok(ranges(movie).includes('DOVIWithHDR10Plus'));
 assert.ok(!ranges().includes('DOVIWithHDR10Plus'),'Generic capability profile stays conservative');
 for(const bad of [{DvProfile:5},{DvProfile:7},{DvBlSignalCompatibilityId:4},{DvBlSignalCompatibilityId:undefined},{VideoRangeType:'DOVI'}]) {
  const invalid=structuredClone(movie);Object.assign(invalid.MediaStreams[0],bad);
  assert.equal(F.policy(invalid,{native:true},-1,hardware).native,false);
  assert.ok(!ranges(invalid).includes(invalid.MediaStreams[0].VideoRangeType));
 }
 assert.equal(F.policy(movie,{native:true},-1,caps).native,false,'SDR display must not receive HDR');
 const eightBit={...hardware,videos:[{...caps.videos[1],bitDepth:8}]};
 assert.equal(F.policy(movie,{native:true},-1,eightBit).native,false);
 assert.ok(!ranges(movie,eightBit).includes('DOVIWithHDR10Plus'));
 const hdr10plus=structuredClone(movie);hdr10plus.MediaStreams[0].VideoRangeType='HDR10Plus';
 assert.equal(F.policy(hdr10plus,{native:true},-1,hardware).native,true);
});
test('Experimental DV7 conversion requires opt-in, eligible hardware, and an eligible source',()=>{
 const hardware={...caps,dolbyVisionConversionAvailable:true};
 const movie={...structuredClone(source),Container:'mkv'};
 Object.assign(movie.MediaStreams[0],{DvProfile:7,VideoRangeType:'DOVIWithEL'});
 const selected={native:true};
 const enabled=F.effectiveCapabilities(hardware,{convertProfile7:true});
 assert.equal(F.policy(movie,selected,-1,enabled).convertProfile7,true);
 const ranges=media=>F.profile(enabled,C.profile(),media).CodecProfiles.find(p=>p.Codec==='hevc').Conditions.find(c=>c.Property==='VideoRangeType').Value.split('|');
 assert.ok(ranges(movie).includes('DOVIWithEL'));
 assert.ok(!ranges().includes('DOVIWithEL'));
 for(const options of [{},{convertProfile7:true,dolbyVision:'off'},{convertProfile7:true,hdr10:'off'}]){
  assert.equal(F.policy(movie,selected,-1,F.effectiveCapabilities(hardware,options)).native,false);
 }
 assert.equal(F.policy(movie,selected,-1,F.effectiveCapabilities(caps,{convertProfile7:true})).native,false);
 assert.equal(F.policy({...movie,Container:'ts'},selected,-1,enabled).native,false);
 movie.MediaStreams[0].DvProfile=undefined;
 assert.equal(F.policy(movie,selected,-1,enabled).native,false);
});

test('mpv opts in to SDR file playback and advertises software audio without relaxing video bounds', () => {
  const file = {...structuredClone(source), Container:'mkv', Protocol:'File'};
  const hardware = {...caps, mpv:true, videoRanges:['SDR','HDR10']};
  const options = {native:true, engine:'mpv'};
  assert.equal(F.policy(file, options, 15, hardware).mpv, true);
  assert.equal(F.policy(file, options, 22, hardware).mpv, true);
  assert.equal(F.policy(file, {native:true}, 15, hardware).mpv, undefined);
  assert.equal(F.policy(file, {...options, native:false}, 15, hardware).native, false);
  assert.equal(F.policy(file, options, 15, caps).mpv, undefined);
  assert.equal(F.policy({...file, IsRemote:true}, options, 15, hardware).mpv, undefined);
  assert.equal(F.policy({...file, Container:'m3u8'}, options, 15, hardware).mpv, undefined);
  const profile = F.profile(hardware, C.profile(), file, true);
  assert.ok(profile.DirectPlayProfiles[0].AudioCodec.split(',').includes('dts'));
  assert.ok(profile.CodecProfiles.find(c => c.Codec === 'hevc').Conditions.some(c => c.Property === 'Width' && c.Value === '3840'));
  file.MediaStreams[0].VideoRangeType = 'HDR10';
  assert.equal(F.policy(file, options, 15, hardware).mpv, undefined);
  assert.equal(F.policy(file, options, 15, hardware).native, true);
});
