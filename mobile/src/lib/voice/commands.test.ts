import { describe, expect, it } from 'vitest';
import { hasWakeWord, parseCommand, stripWake, yesNo } from './commands';

describe('wake word', () => {
  it('strips a leading Jarvis (English and Devanagari)', () => {
    expect(stripWake('Jarvis, note likho: kal meeting')).toBe('note likho: kal meeting');
    expect(stripWake('hey jarvis kya haal hai')).toBe('kya haal hai');
    expect(stripWake('जार्विस स्क्रीन पर क्या है')).toBe('स्क्रीन पर क्या है');
    expect(stripWake('note likho')).toBe('note likho');
  });

  it('detects whether a phrase addressed Jarvis', () => {
    expect(hasWakeWord('Jarvis, open YouTube')).toBe(true);
    expect(hasWakeWord('jarvis')).toBe(true);
    expect(hasWakeWord('YouTube kholo')).toBe(false);
  });
});

describe('parseCommand', () => {
  it('writes notes', () => {
    expect(parseCommand('Jarvis, note likho: kal 10 baje meeting')).toEqual({
      kind: 'note',
      body: 'kal 10 baje meeting',
    });
  });

  it('checks notes instead of writing one when asked to recall', () => {
    expect(parseCommand('mera notes check karo').kind).toBe('recall');
    expect(parseCommand('maine kya note kiya').kind).toBe('recall');
  });

  it('learns a rule with "yaad rakho"', () => {
    expect(parseCommand('yaad rakho: mujhe Hindi me jawab dena')).toEqual({
      kind: 'remember',
      body: 'mujhe Hindi me jawab dena',
    });
  });

  it('reads WhatsApp notifications aloud', () => {
    expect(parseCommand('WhatsApp par naye message padho')).toEqual({ kind: 'readWhatsApp' });
    expect(parseCommand('Jarvis, WhatsApp messages sunao')).toEqual({ kind: 'readWhatsApp' });
  });

  it('parses WhatsApp send and compose requests', () => {
    expect(parseCommand('WhatsApp par Amit ko message bhejo ki kal aaunga')).toEqual({
      kind: 'whatsapp',
      to: 'Amit',
      message: 'kal aaunga',
      send: true,
    });
    expect(parseCommand('WhatsApp par 9876543210 ko message bhej do ki aa raha hoon')).toEqual({
      kind: 'whatsapp',
      to: '9876543210',
      message: 'aa raha hoon',
      send: true,
    });
    const compose = parseCommand('WhatsApp par Amit ko message likho ki kal aaunga');
    expect(compose).toMatchObject({ kind: 'whatsapp', to: 'Amit', message: 'kal aaunga', send: false });
  });

  it('does not confuse a composed message that mentions new messages with reading notifications', () => {
    const intent = parseCommand('WhatsApp par Amit ko message bhejo ki naye message aaye');
    expect(intent.kind).toBe('whatsapp');
    expect(intent).toMatchObject({ to: 'Amit', send: true });
  });

  it('passes the screen question to the screen intent', () => {
    const intent = parseCommand('Jarvis, screen par kya hai?');
    expect(intent.kind).toBe('screen');
  });

  it('detects self-upgrade research and keeps the topic', () => {
    const intent = parseCommand('Khud ko upgrade karo: accessibility automation');
    expect(intent).toEqual({ kind: 'upgrade', topic: 'accessibility automation' });
    expect(parseCommand('naya feature research karo voice wake word').kind).toBe('upgrade');
  });

  it('opens apps when asked to kholo / open', () => {
    expect(parseCommand('YouTube kholo')).toEqual({ kind: 'openApp', app: 'youtube' });
    expect(parseCommand('Gemini open karo')).toEqual({ kind: 'openApp', app: 'gemini' });
    expect(parseCommand('ChatGPT kholo')).toEqual({ kind: 'openApp', app: 'chatgpt' });
  });

  it('runs Gemini / ChatGPT macros with the prompt kept intact', () => {
    expect(parseCommand('Gemini se poochho duniya ka sabse bada pahaad')).toEqual({
      kind: 'askApp',
      app: 'gemini',
      prompt: 'duniya ka sabse bada pahaad',
    });
    expect(parseCommand('ChatGPT ko bolo ek shayari likho')).toEqual({
      kind: 'askApp',
      app: 'chatgpt',
      prompt: 'ek shayari likho',
    });
  });

  it('turns a YouTube play/search request into a search query', () => {
    expect(parseCommand('YouTube par lofi songs chalao')).toEqual({
      kind: 'youtube',
      query: 'lofi songs',
    });
    expect(parseCommand('youtube me best hindi songs search karo')).toEqual({
      kind: 'youtube',
      query: 'best hindi songs',
    });
  });

  it('extracts web searches and active-app search/type commands', () => {
    expect(parseCommand('search karo best phone under 20000')).toEqual({
      kind: 'searchType',
      text: 'best phone under 20000',
      mode: 'search',
    });
    expect(parseCommand('upar search bar me Virat Kohli search karo')).toEqual({
      kind: 'searchType',
      text: 'Virat Kohli',
      mode: 'search',
    });
    expect(parseCommand('type karo hello world')).toEqual({
      kind: 'searchType',
      text: 'hello world',
      mode: 'type',
    });
    expect(parseCommand('likho hello boss')).toEqual({
      kind: 'searchType',
      text: 'hello boss',
      mode: 'type',
    });
    expect(parseCommand('Dilruba, search karo Virat Kohli')).toEqual({
      kind: 'searchType',
      text: 'Virat Kohli',
      mode: 'search',
    });
    expect(parseCommand('Jarvis type karo hello')).toEqual({
      kind: 'searchType',
      text: 'hello',
      mode: 'type',
    });
    expect(parseCommand('search best phone under 20000')).toEqual({
      kind: 'search',
      query: 'best phone under 20000',
    });
  });

  it('falls back to a normal chat question', () => {
    expect(parseCommand('Jarvis, Delhi me kal mausam kaisa hai?')).toEqual({
      kind: 'chat',
      text: 'Delhi me kal mausam kaisa hai?',
    });
    expect(parseCommand('Jarvis')).toEqual({ kind: 'chat', text: '' });
  });
});

describe('yesNo', () => {
  it('accepts Hinglish and English yes', () => {
    for (const s of ['haan', 'Haan bhej do', 'ha', 'yes', 'bhej do', 'bhejo', 'ok', 'kar do', 'Jarvis, haan']) {
      expect(yesNo(s), s).toBe('yes');
    }
  });

  it('accepts no and cancel words', () => {
    for (const s of ['nahi', 'na', 'no', 'mat bhejo', 'cancel', 'ruko', 'rehne do']) {
      expect(yesNo(s), s).toBe('no');
    }
  });

  it('returns unknown for anything else', () => {
    expect(yesNo('kal milte hain')).toBe('unknown');
    expect(yesNo('')).toBe('unknown');
  });
});

describe('upgraded phone intents', () => {
  it('reads any notification or WhatsApp notifications aloud', () => {
    expect(parseCommand('mera notification padho')).toEqual({ kind: 'readNotifications' });
    expect(parseCommand('notifications sunao')).toEqual({ kind: 'readNotifications' });
    expect(parseCommand('WhatsApp ke notifications padho')).toEqual({ kind: 'readNotifications', app: 'whatsapp' });
    expect(parseCommand('mera notification clear karo').kind).toBe('chat');
  });

  it('parses plain WhatsApp compose requests without a verb', () => {
    expect(parseCommand('WhatsApp Amit: kal aaunga')).toEqual({
      kind: 'whatsapp',
      to: 'Amit',
      message: 'kal aaunga',
      send: false,
    });
    expect(parseCommand('WhatsApp par Amit ko: kal aaunga bhej do')).toEqual({
      kind: 'whatsapp',
      to: 'Amit',
      message: 'kal aaunga',
      send: true,
    });
  });

  it('uses fuzzy app matching and suggests a likely app for misheard names', () => {
    expect(parseCommand('watsapp kholo')).toEqual({ kind: 'openApp', app: 'whatsapp' });
    expect(parseCommand('yotube open karo')).toEqual({ kind: 'openApp', app: 'youtube' });
    expect(parseCommand('whatsaap kholo')).toMatchObject({ kind: 'openApp', app: 'whatsapp' });
    expect(parseCommand('calculator kholo')).toMatchObject({ kind: 'openUnknown', heard: 'calculator' });
  });

  it('switches themes by voice, including Jarvis Mode and accents', () => {
    expect(parseCommand('Spider Mode')).toEqual({ kind: 'theme', theme: 'spider' });
    expect(parseCommand('jarvis mode')).toEqual({ kind: 'theme', theme: 'jarvis' });
    expect(parseCommand('Jarvis, activate Doom Mode')).toEqual({ kind: 'theme', theme: 'doom' });
    expect(parseCommand('Thunder Mode lagao')).toEqual({ kind: 'theme', theme: 'thunder' });
    expect(parseCommand('neon blue theme')).toEqual({ kind: 'theme', theme: 'neon' });
  });

  it('renames the assistant by voice and honours the custom name for wake stripping', () => {
    expect(parseCommand('assistant name Friday rakho')).toEqual({ kind: 'setName', name: 'Friday' });
    expect(stripWake('Friday YouTube kholo', 'Friday')).toBe('YouTube kholo');
    expect(parseCommand('Friday YouTube kholo', { assistantName: 'Friday' })).toEqual({ kind: 'openApp', app: 'youtube' });
    expect(hasWakeWord('Friday kya haal hai', 'Friday')).toBe(true);
  });

  it('answers offline maths and time requests', () => {
    expect(parseCommand('2 plus 2 kitna hai')).toMatchObject({ kind: 'math', value: 4 });
    expect(parseCommand('15% of 200')).toMatchObject({ kind: 'math', value: 30 });
    expect(parseCommand('time kya hai')).toEqual({ kind: 'time', what: 'time' });
    expect(parseCommand('aaj ki date batao')).toEqual({ kind: 'time', what: 'date' });
  });

  it('parses offline file tool commands', () => {
    expect(parseCommand('meri files dikhao')).toEqual({ kind: 'file', action: 'list' });
    expect(parseCommand('file notes.txt kholo')).toEqual({ kind: 'file', action: 'open', name: 'notes.txt' });
    expect(parseCommand('notes.txt kholo')).toEqual({ kind: 'file', action: 'open', name: 'notes.txt' });
    expect(parseCommand('notes.txt compress karo')).toEqual({ kind: 'file', action: 'compress', name: 'notes.txt' });
    expect(parseCommand('notes.txt delete karo')).toEqual({ kind: 'file', action: 'delete', name: 'notes.txt' });
    expect(parseCommand('file notes.txt ki details')).toEqual({ kind: 'file', action: 'details', name: 'notes.txt' });
    expect(parseCommand('undo delete')).toEqual({ kind: 'file', action: 'undo' });
  });

  it('routes Instagram open, Instagram DM, music, camera vision, pipeline, and routines', () => {
    expect(parseCommand('Instagram open karo')).toEqual({ kind: 'openApp', app: 'instagram' });
    expect(parseCommand('Instagram par Akash Tyagi ko hello bhejo')).toEqual({
      kind: 'instagram',
      to: 'Akash Tyagi',
      message: 'hello',
      send: true,
    });
    expect(parseCommand('Gaana bajao Kesariya')).toEqual({ kind: 'music', query: 'Kesariya' });
    expect(parseCommand('camera mein kya dikh raha hai?').kind).toBe('camera');
    expect(parseCommand('ye dekh ke batao').kind).toBe('camera');
    expect(parseCommand('Gemini se video banwa kar Instagram par post kar do').kind).toBe('pipeline');
    const rt = parseCommand(
      'Jarvis suno, roz 8:00 baje Google Gemini khol kar mere liye ek achi si video banwana aur mere Instagram Akash Tyagi par post/send kar dena',
    );
    expect(rt.kind).toBe('scheduleRoutine');
  });

  it('routes torch, hardware controls, alarms, morning briefing, and reel creation', () => {
    expect(parseCommand('Hello Jarvis, torch on kar do')).toEqual({ kind: 'torch', on: true });
    expect(parseCommand('torch band kar do')).toEqual({ kind: 'torch', on: false });
    expect(parseCommand('volume up')).toEqual({ kind: 'deviceControl', action: 'volume_up' });
    expect(parseCommand('bluetooth settings kholo')).toEqual({ kind: 'deviceControl', action: 'bluetooth_settings' });
    expect(parseCommand('subah 7 baje alarm lagao')).toMatchObject({ kind: 'deviceControl', action: 'set_alarm', hour: 7, minute: 0 });
    expect(parseCommand('Good morning briefing')).toEqual({ kind: 'morningBriefing' });
    expect(parseCommand('Instagram mein AI tech pe Reel bana kar daal do')).toEqual({
      kind: 'reel',
      platform: 'instagram',
      topic: 'AI tech',
    });
  });

  it('handles Devanagari wake fillers, WhatsApp search-then-send, and stray words', () => {
    expect(hasWakeWord('हे जार्विस YouTube kholo')).toBe(true);
    expect(hasWakeWord('हेलो जार्विस')).toBe(true);
    expect(stripWake('हे जार्विस PhonePe kholo')).toBe('PhonePe kholo');
    expect(parseCommand('WhatsApp pe Ayush search karke hi bhejo')).toEqual({
      kind: 'whatsapp',
      to: 'Ayush',
      message: 'hi',
      send: true,
    });
    expect(parseCommand('WhatsApp bhejo').kind).toBe('chat');
  });

  it('parses live 9-agent switching and interconnected handoff commands without breaking theme phrases', () => {
    expect(parseCommand('Switch to Ultron')).toEqual({ kind: 'switchAgent', agent: 'ultron' });
    expect(parseCommand('Switch to Hacker')).toEqual({ kind: 'switchAgent', agent: 'hacker' });
    expect(parseCommand('Hacker')).toEqual({ kind: 'switchAgent', agent: 'hacker' });
    expect(parseCommand('Hacker se poocho')).toEqual({ kind: 'switchAgent', agent: 'hacker' });
    expect(parseCommand('Hacker se poocho OWASP top 10')).toEqual({
      kind: 'agentHandoff',
      tasks: [{ agent: 'hacker', task: 'OWASP top 10' }],
    });
    expect(parseCommand('Ultron par switch karo')).toEqual({ kind: 'switchAgent', agent: 'ultron' });
    expect(parseCommand('Dilruba ko bulao')).toEqual({ kind: 'switchAgent', agent: 'dilruba' });
    expect(parseCommand('Spidey aao')).toEqual({ kind: 'switchAgent', agent: 'spidey' });
    expect(parseCommand('Spider Mode')).toEqual({ kind: 'theme', theme: 'spider' });

    const handoff = parseCommand('Jarvis, Ultron se debug karwao aur Spidey se WhatsApp bhej do');
    expect(handoff.kind).toBe('agentHandoff');
    if (handoff.kind === 'agentHandoff') {
      expect(handoff.tasks.map((t) => t.agent)).toEqual(['ultron', 'spidey']);
    }
  });

  it('strips filler/open phrases in WhatsApp contact parsing and normalizes hay -> Hi', () => {
    expect(parseCommand('mere phone mein WhatsApp kholo aur Neelam ko hay bhejo')).toEqual({
      kind: 'whatsapp',
      to: 'Neelam',
      message: 'Hi',
      send: true,
    });
    expect(parseCommand('WhatsApp open karo aur Amit BigBasket ko hello bhej do')).toEqual({
      kind: 'whatsapp',
      to: 'Amit BigBasket',
      message: 'hello',
      send: true,
    });
    expect(parseCommand('Whatsapp open karo or Amit big basket ko hi send karo')).toEqual({
      kind: 'whatsapp',
      to: 'Amit big basket',
      message: 'hi',
      send: true,
    });
    expect(parseCommand('mere phone mein WhatsApp kholo fir Neelam ko hello bhejo')).toEqual({
      kind: 'whatsapp',
      to: 'Neelam',
      message: 'hello',
      send: true,
    });
    expect(parseCommand('WhatsApp open karo and Rahul ko ok bhejo')).toEqual({
      kind: 'whatsapp',
      to: 'Rahul',
      message: 'ok',
      send: true,
    });
  });

  it('parses War Room meeting, daily scheduling, and multi-agent co-creation commands', () => {
    expect(parseCommand('Jarvis, sabki meeting bulao')).toEqual({ kind: 'warRoom', action: 'start' });
    expect(parseCommand('Start War Room')).toEqual({ kind: 'warRoom', action: 'start' });
    expect(parseCommand('Roz 9:00 baje War Room meeting lagao')).toEqual({
      kind: 'warRoom',
      action: 'schedule',
      hour: 9,
      minute: 0,
    });
    const co = parseCommand('Jarvis, Dilruba aur Thunder milkar ek romantic gaana banao');
    expect(co.kind).toBe('coCreate');
    if (co.kind === 'coCreate') {
      expect(co.format).toBe('song');
      expect(co.agents).toContain('dilruba');
      expect(co.agents).toContain('thunder');
    }
  });

  it('routes meeting / chat room / sabko bulao directly to War Room, plus Gemini upgrade, Reel vision & scroll', () => {
    expect(parseCommand('meeting arrange karo')).toEqual({ kind: 'warRoom', action: 'start' });
    expect(parseCommand('chat room kholo')).toEqual({ kind: 'warRoom', action: 'start' });
    expect(parseCommand('sabko bulao')).toEqual({ kind: 'warRoom', action: 'start' });
    expect(parseCommand('Gemini mein jaake apne aap ko upgrade karne ke features dhoondho').kind).toBe('geminiUpgrade');
    expect(parseCommand('Gemini se naye upgrades poocho').kind).toBe('geminiUpgrade');
    expect(parseCommand('apne aap ko upgrade karo').kind).toBe('geminiUpgrade');
    expect(parseCommand('update check karo')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('app update karo')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('check for updates')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('implement ho gaya kya')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('update hua kya')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('build status')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('GitHub check karo')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('github par latest release dekho')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('apne andar check karo')).toEqual({ kind: 'checkUpdate' });
    expect(parseCommand('khud ko check karo')).toEqual({ kind: 'checkUpdate' });
    // Repo registry asks stay separate from update checks; generic "apna khana check" is untouched.
    expect(parseCommand('repo_registry.json dikhao')).toEqual({ kind: 'repoRegistry' });
    expect(parseCommand('mere repos list karo')).toEqual({ kind: 'repoRegistry' });
    expect(parseCommand('search repo_registry for whatsapp')).toEqual({
      kind: 'repoRegistry',
      query: 'whatsapp',
    });
    expect(parseCommand('apna khana check karo').kind).not.toBe('checkUpdate');
    expect(parseCommand('Amit big basket ki chat open karo')).toEqual({
      kind: 'whatsapp',
      to: 'Amit big basket',
      message: '',
      send: false,
    });
    expect(parseCommand('or Amit big basket ki chat kholo')).toEqual({
      kind: 'whatsapp',
      to: 'Amit big basket',
      message: '',
      send: false,
    });
    expect(parseCommand('ye game open karo aur play karo').kind).toBe('visualPlay');
    expect(parseCommand('ludo open karo aur play karo')).toMatchObject({ kind: 'visualPlay', app: 'ludo' });
    expect(parseCommand('is reel mein kya hai')).toMatchObject({ kind: 'screenVisionReel', multiFrame: true });
    expect(parseCommand('yeh dekho')).toMatchObject({ kind: 'screenVisionReel', multiFrame: false });
    // Generic text questions must never trigger MediaProjection screen capture.
    expect(parseCommand('iska matlab kya hai').kind).not.toBe('screenVisionReel');
    expect(parseCommand('iska matlab kya hai').kind).not.toBe('screen');
    expect(parseCommand('is video ka matlab kya hai')).toMatchObject({ kind: 'screenVisionReel', multiFrame: true });
    expect(parseCommand('neeche scroll karo')).toEqual({ kind: 'scroll', direction: 'down' });
    expect(parseCommand('scroll up')).toEqual({ kind: 'scroll', direction: 'up' });
    expect(parseCommand('Hello')).toEqual({ kind: 'greeting', text: 'Hello' });
    expect(parseCommand('namaste')).toEqual({ kind: 'greeting', text: 'namaste' });
    expect(parseCommand('Screenshot send karo')).toEqual({ kind: 'localScreenshot' });
  });

  it('routes natural Hinglish agent switches, generic mode cycling, permanent save/recall, content pipeline & project delegation', () => {
    expect(parseCommand('Ultron ko bulao')).toEqual({ kind: 'switchAgent', agent: 'ultron' });
    expect(parseCommand('Spidey ko bula')).toEqual({ kind: 'switchAgent', agent: 'spidey' });
    expect(parseCommand('Thunder ko bhej')).toEqual({ kind: 'switchAgent', agent: 'thunder' });
    expect(parseCommand('Vision ko bhej de')).toEqual({ kind: 'switchAgent', agent: 'vision' });
    expect(parseCommand('memory ko bulao')).toEqual({ kind: 'switchAgent', agent: 'hacker' });
    expect(parseCommand('Dilruba se baat karni hai')).toEqual({ kind: 'switchAgent', agent: 'dilruba' });
    expect(parseCommand('Sentinel par switch karo')).toEqual({ kind: 'switchAgent', agent: 'sentinel' });

    expect(parseCommand('change kar')).toEqual({ kind: 'cycleAgent' });
    expect(parseCommand('mode switch kar')).toEqual({ kind: 'cycleAgent' });
    expect(parseCommand('agent change karo')).toEqual({ kind: 'cycleAgent' });
    expect(parseCommand('mujhse baat nahi karni change kar')).toEqual({ kind: 'cycleAgent' });

    expect(parseCommand('isko permanent save karo')).toEqual({ kind: 'permanentSave', body: '' });
    expect(parseCommand('ye yaad rakhna: kal doctor ko call karna')).toEqual({
      kind: 'permanentSave',
      body: 'kal doctor ko call karna',
    });
    expect(parseCommand('hamesha ke liye save kar lo')).toEqual({ kind: 'permanentSave', body: '' });
    expect(parseCommand('baad mein batana')).toEqual({ kind: 'permanentSave', body: '' });
    expect(parseCommand('maine kya save karwaya tha?')).toEqual({ kind: 'permanentRecall', query: '' });
    expect(parseCommand('wo baat yaad hai?')).toEqual({ kind: 'permanentRecall', query: '' });

    expect(parseCommand('J.A.R.V.I.S notebook kholo')).toEqual({ kind: 'contentPipeline', notebookOnly: true });
    expect(parseCommand('daily content pipeline chalao')).toEqual({ kind: 'contentPipeline' });

    expect(parseCommand('AntiGravity ko jarvis mein ye kaam bolo: fix login bug')).toEqual({
      kind: 'delegateProject',
      targetApp: 'antigem',
      project: 'jarvis',
      instruction: 'fix login bug',
    });
    expect(parseCommand('AI Studio ko ye prompt bhejo create a cyber HUD')).toEqual({
      kind: 'delegateProject',
      targetApp: 'aistudio',
      project: '',
      instruction: 'create a cyber HUD',
    });
    expect(parseCommand('check karo kaam kitna hua')).toMatchObject({ kind: 'checkProjectStatus' });

    // Zero-LLM WhatsApp Send Button & Instagram Reel gesture shortcuts
    expect(parseCommand('send button dabao')).toEqual({ kind: 'pressSend' });
    expect(parseCommand('send daba do')).toEqual({ kind: 'pressSend' });
    expect(parseCommand('send karo')).toEqual({ kind: 'pressSend' });
    expect(parseCommand('message bhej do')).toEqual({ kind: 'pressSend' });
    expect(parseCommand('bhej do')).toEqual({ kind: 'pressSend' });
    expect(parseCommand('reel scroll karo')).toEqual({ kind: 'scroll', direction: 'down' });
    expect(parseCommand('next reel')).toEqual({ kind: 'scroll', direction: 'down' });
    expect(parseCommand('agla reel')).toEqual({ kind: 'scroll', direction: 'down' });
    expect(parseCommand('swipe up')).toEqual({ kind: 'scroll', direction: 'down' });
    expect(parseCommand('niche karo')).toEqual({ kind: 'scroll', direction: 'down' });
    expect(parseCommand('upar karo')).toEqual({ kind: 'scroll', direction: 'up' });
    expect(parseCommand('swipe down')).toEqual({ kind: 'scroll', direction: 'up' });
    expect(parseCommand('like karo')).toEqual({ kind: 'mediaGesture', action: 'like' });
    expect(parseCommand('pause karo')).toEqual({ kind: 'mediaGesture', action: 'togglePlay' });
    expect(parseCommand('play karo')).toEqual({ kind: 'mediaGesture', action: 'togglePlay' });
  });

  it('parses JARVIS ULTRA Phase 2 Device, Call, SMS, DND, Timer & Power Menu commands', () => {
    expect(parseCommand('DND on karo')).toEqual({ kind: 'dnd', on: true });
    expect(parseCommand('do not disturb band karo')).toEqual({ kind: 'dnd', on: false });
    expect(parseCommand('5 minute ka timer lagao')).toEqual({ kind: 'timer', seconds: 300, label: '5 minute timer' });
    expect(parseCommand('power menu kholo')).toEqual({ kind: 'powerDialog' });
    expect(parseCommand('hotspot settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'hotspot' });
    expect(parseCommand('storage settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'storage' });
    expect(parseCommand('mere missed calls batao')).toEqual({ kind: 'readCalls' });
    expect(parseCommand('SMS padho')).toEqual({ kind: 'readSms' });
    expect(parseCommand('Rahul ko call karo')).toEqual({ kind: 'call', target: 'Rahul' });
    expect(parseCommand('call Mummy')).toEqual({ kind: 'call', target: 'Mummy' });
    expect(parseCommand('Amit ko SMS bhejo ki main 10 minute me aaunga')).toEqual({
      kind: 'sms',
      to: 'Amit',
      body: 'main 10 minute me aaunga',
    });
  });

  it('routes all 13 Instagram Agent Skills voice & slash triggers', () => {
    expect(parseCommand('reel script likho Jarvis AI')).toEqual({ kind: 'igSkill', skill: 'ig-reel', input: 'Jarvis AI' });
    expect(parseCommand('viral hook banao coding reels')).toEqual({ kind: 'igSkill', skill: 'ig-reel', input: 'coding reels' });
    expect(parseCommand('weekly instagram plan banao')).toEqual({ kind: 'igSkill', skill: 'ig-plan', input: '' });
    expect(parseCommand('profile audit karo')).toEqual({ kind: 'igSkill', skill: 'ig-profile', input: '' });
    expect(parseCommand('comment ka reply do')).toEqual({ kind: 'igSkill', skill: 'ig-reply', input: '' });
    expect(parseCommand('/ig-human stop scrolling leverage AI')).toEqual({
      kind: 'igSkill',
      skill: 'ig-human',
      input: 'stop scrolling leverage AI',
    });
  });

  it('routes live system status and battery/RAM/task questions to the real telemetry intent', () => {
    expect(parseCommand('system status batao')).toEqual({ kind: 'systemStatus' });
    expect(parseCommand('phone ka status check karo')).toEqual({ kind: 'systemStatus' });
    expect(parseCommand('battery kitni hai')).toEqual({ kind: 'systemStatus' });
    expect(parseCommand('RAM kitna use ho raha hai')).toEqual({ kind: 'systemStatus' });
    expect(parseCommand('kitne tasks pending hain')).toEqual({ kind: 'systemStatus' });
    expect(parseCommand('pending tasks count batao')).toEqual({ kind: 'systemStatus' });
    // Settings commands still open the right system screen.
    expect(parseCommand('battery settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'battery' });
  });

  it('routes technical direct handoffs to Ultron/Hacker and keeps creative with Dilruba', () => {
    const bug = parseCommand('Dilruba yeh bug fix kar do');
    expect(bug.kind).toBe('agentHandoff');
    if (bug.kind === 'agentHandoff') {
      expect(bug.tasks).toHaveLength(1);
      expect(bug.tasks[0].agent).toBe('ultron');
    }
    const sec = parseCommand('Dilruba security audit karo');
    expect(sec.kind).toBe('agentHandoff');
    if (sec.kind === 'agentHandoff') {
      expect(sec.tasks[0].agent).toBe('hacker');
    }
    const creative = parseCommand('Dilruba shaam ko romantic shayari sunao');
    expect(creative.kind).toBe('agentHandoff');
    if (creative.kind === 'agentHandoff') {
      expect(creative.tasks[0].agent).toBe('dilruba');
    }
  });

  it('keeps a pasted multi-line prompt as one task unless lines explicitly address distinct agents', () => {
    const one = parseCommand('Ultron yeh bug fix karo:\n- login crash\n- token refresh fail\n- add regression test');
    expect(one.kind).toBe('agentHandoff');
    if (one.kind === 'agentHandoff') {
      expect(one.tasks).toHaveLength(1);
      expect(one.tasks[0].agent).toBe('ultron');
      expect(one.tasks[0].task).toContain('login crash');
      expect(one.tasks[0].task).toContain('add regression test');
    }
    const two = parseCommand('Ultron: yeh bug fix karo\nDilruba: ek romantic shayari sunao');
    expect(two.kind).toBe('agentHandoff');
    if (two.kind === 'agentHandoff') {
      expect(two.tasks).toHaveLength(2);
      expect(two.tasks.find((t) => t.agent === 'ultron')?.task).toContain('bug fix');
      expect(two.tasks.find((t) => t.agent === 'dilruba')?.task).toContain('shayari');
    }
  });

  it('parses Hindi/Hinglish/English fuzzy screen, sleep & power commands without colliding with torch/apps', () => {
    // Wake / Screen On
    expect(parseCommand('screen on')).toEqual({ kind: 'wakeScreen' });
    expect(parseCommand('screen jala do')).toEqual({ kind: 'wakeScreen' });
    expect(parseCommand('skreen jla do')).toEqual({ kind: 'wakeScreen' });
    expect(parseCommand('wake up')).toEqual({ kind: 'wakeScreen' });
    expect(parseCommand('स्क्रीन जला दो')).toEqual({ kind: 'wakeScreen' });

    // Lock / Screen Off
    expect(parseCommand('screen off')).toEqual({ kind: 'lockScreen' });
    expect(parseCommand('lock screen')).toEqual({ kind: 'lockScreen' });
    expect(parseCommand('lok screen')).toEqual({ kind: 'lockScreen' });
    expect(parseCommand('screen band karo')).toEqual({ kind: 'lockScreen' });
    expect(parseCommand('स्क्रीन बंद करो')).toEqual({ kind: 'lockScreen' });

    // Sleep / Stop Listening
    expect(parseCommand('Jarvis off ho jao')).toEqual({ kind: 'sleepVoice' });
    expect(parseCommand('jarvis of ho jao')).toEqual({ kind: 'sleepVoice' });
    expect(parseCommand('So jao Jarvis')).toEqual({ kind: 'sleepVoice' });
    expect(parseCommand('stop listening')).toEqual({ kind: 'sleepVoice' });
    expect(parseCommand('सो जाओ जार्विस')).toEqual({ kind: 'sleepVoice' });

    // Shutdown / Power Menu (honest GLOBAL_ACTION_POWER_DIALOG)
    expect(parseCommand('shutdown')).toEqual({ kind: 'powerDialog' });
    expect(parseCommand('shat down')).toEqual({ kind: 'powerDialog' });
    expect(parseCommand('phone band karo')).toEqual({ kind: 'powerDialog' });
    expect(parseCommand('शट डाउन')).toEqual({ kind: 'powerDialog' });
    expect(parseCommand('पावर मेनू')).toEqual({ kind: 'powerDialog' });

    // Must not collide with torch
    expect(parseCommand('torch band karo')).toEqual({ kind: 'torch', on: false });
  });
});
