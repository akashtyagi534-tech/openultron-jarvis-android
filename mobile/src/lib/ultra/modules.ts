/**
 * JARVIS ULTRA — Complete 21-Module Registry, 6 Specialized Agents &
 * Module 21 Built-in Core Voice Command Registry (20 commands).
 *
 * Every module status is reported honestly based on real code in this repo:
 *  - `live`: Implemented and runnable directly on-device/in-app.
 *  - `intent-assisted`: Works via Android Intents / Accessibility / user confirmation.
 *  - `needs-config`: Requires API keys, external webhook/MQTT/Home Assistant, or account setup.
 *  - `partial`: Core helpers exist; OS/third-party restrictions limit full unattended automation.
 */
import type { JarvisTab } from '../jarvis-nav';
import type { AgentId } from '../agents/registry';
import type { SpecialistRoleId } from '../agents/specialistRoles';

export type UltraEngineId = 'voice' | 'brain' | 'action';
export type UltraModuleStatus = 'live' | 'intent-assisted' | 'needs-config' | 'partial';

export type UltraModuleDef = {
  id: number;
  slug: string;
  title: string;
  engine: UltraEngineId;
  status: UltraModuleStatus;
  tab: JarvisTab;
  summary: string;
  permissions: string[];
  features: string[];
  testCommand: string;
};

export type SpecializedAgentDef = {
  id:
    | 'web_research'
    | 'coding'
    | 'file_management'
    | 'phone_control'
    | 'social_media'
    | 'business_management';
  name: string;
  engine: UltraEngineId;
  hostAgent: AgentId;
  specialistRole?: SpecialistRoleId;
  description: string;
};

export type CoreVoiceCommandSpec = {
  id: number;
  phrase: string;
  expectedKind: string;
  moduleId: number;
  actionSummary: string;
};

const STORAGE_KEY = 'jarvis.ultra.modules.v1';

export const SPECIALIZED_AGENTS: SpecializedAgentDef[] = [
  {
    id: 'web_research',
    name: 'Web Research Agent',
    engine: 'brain',
    hostAgent: 'jarvis',
    specialistRole: 'web',
    description: 'Live Google Search grounding, deep research, price/item comparisons, and cited summaries.',
  },
  {
    id: 'coding',
    name: 'Coding Agent',
    engine: 'brain',
    hostAgent: 'ultron',
    specialistRole: 'testing',
    description: 'Programming help, debugging, Android/Web dev workflows, test generation, and self-upgrade prompts.',
  },
  {
    id: 'file_management',
    name: 'File Management Agent',
    engine: 'action',
    hostAgent: 'hacker',
    specialistRole: 'file',
    description: 'PDF/DOCX/XLSX/PPTX reading and creation, ZIP compression, duplicate detection, and backups.',
  },
  {
    id: 'phone_control',
    name: 'Phone Control Agent',
    engine: 'action',
    hostAgent: 'spidey',
    specialistRole: 'browser',
    description: 'Accessibility automation, system toggles, app launches, gestures, screen reading, and navigation.',
  },
  {
    id: 'social_media',
    name: 'Social Media Agent',
    engine: 'action',
    hostAgent: 'thunder',
    description: 'Instagram/YouTube/Facebook/Telegram drafts, reel scripts, hashtags, captions, and content calendars.',
  },
  {
    id: 'business_management',
    name: 'Business Management Agent',
    engine: 'brain',
    hostAgent: 'biz',
    description: 'Daily reports, attendance, hiring posters, candidate drafts, invoices, GST/salary math, and client tracking.',
  },
];

export const ULTRA_MODULES: UltraModuleDef[] = [
  {
    id: 1,
    slug: 'voice-conversation',
    title: 'Voice Assistant & Conversation',
    engine: 'voice',
    status: 'live',
    tab: 'voice',
    summary: 'Wake word, continuous hands-free listening, Hindi/English/Hinglish/Indian languages, Neural & VelvetVoice TTS, barge-in, and offline voice commands.',
    permissions: ['Microphone', 'Overlay'],
    features: [
      'Custom wake word & hands-free continuous conversation mode',
      'Multilingual support: Hindi, English, Hinglish & Indian languages',
      'Neural TTS + selectable Male/Female & custom VelvetVoice cloning',
      'Barge-in mid-sentence interruption with VAD',
      'Multi-turn context retention & follow-up understanding',
      'Q&A, jokes, stories, shayari, poetry & daily briefings',
      'Owner recognition by name & Boss Voiceprint multi-user profile',
      'Offline voice command router when internet is unavailable',
    ],
    testCommand: 'Hello Jarvis',
  },
  {
    id: 2,
    slug: 'phone-control',
    title: 'Mobile Phone Control',
    engine: 'action',
    status: 'intent-assisted',
    tab: 'device',
    summary: 'System toggles, brightness/volume, battery/RAM/CPU/storage diagnostics, app launching, screenshots, screen recording assist, and screen reading.',
    permissions: ['Accessibility Service', 'Device Admin / Screen Lock'],
    features: [
      'Lock phone via Accessibility/Device Admin & open Settings',
      'Wi-Fi, Bluetooth, Mobile Data, Hotspot, Flashlight, Silent, DND & Airplane Mode',
      'Brightness & Volume sliders/controls',
      'Battery status, Battery Saver, Storage, RAM & CPU info, Power Menu/Restart',
      'Open installed apps, app search, recent apps, in-app navigation',
      'Take screenshot, start screen recording assist & understand current screen',
    ],
    testCommand: 'Turn on flashlight',
  },
  {
    id: 3,
    slug: 'calling-contacts',
    title: 'Calling & Contacts',
    engine: 'action',
    status: 'intent-assisted',
    tab: 'device',
    summary: 'Fuzzy contact lookup, direct call/dial, missed calls, call history, emergency contact calling, call reminders, and post-call notes.',
    permissions: ['Contacts', 'Call & SMS'],
    features: [
      'Call by contact name or raw number & fuzzy contact search',
      'End/answer call, speakerphone & Bluetooth routing (OS-dependent)',
      'Read missed calls & show call history',
      'Voice contact save/update/delete drafts',
      'Emergency contact calling, call reminders, in-call search & post-call notes',
    ],
    testCommand: 'Call Waseem Sir',
  },
  {
    id: 4,
    slug: 'messaging-email',
    title: 'WhatsApp, SMS & Messaging',
    engine: 'action',
    status: 'intent-assisted',
    tab: 'apps',
    summary: 'WhatsApp/SMS/Telegram/Email compose drafts, notification reading, Hinglish transliteration, typo correction, translation, and summaries.',
    permissions: ['Accessibility Service', 'Notification Listener', 'Call & SMS'],
    features: [
      'Open WhatsApp, text/voice/group message drafting with confirmation',
      'Dictation & typo/Hinglish transliteration auto-correction',
      'Send/read SMS & read WhatsApp notifications aloud',
      'Auto-generate Hindi/English replies, translate, summarize & highlight important alerts',
      'Telegram message drafting & Email compose/read/reply suite',
    ],
    testCommand: 'Read my notifications',
  },
  {
    id: 5,
    slug: 'internet-search',
    title: 'Internet & Google Search',
    engine: 'brain',
    status: 'needs-config',
    tab: 'brain',
    summary: 'Live Google Search grounding, news, weather, time/date, sports, YouTube search, website/PDF summarizers, comparisons, and govt sites.',
    permissions: [],
    features: [
      'Voice Google Search with spoken explanation',
      'Live news, weather, date/time, cricket scores & sports updates',
      'Public info about places/people, open websites, YouTube search',
      'YouTube, website & PDF summaries',
      'Deep research & side-by-side comparison',
      'Government schemes info, official portals & form-filling prep',
    ],
    testCommand: 'Search on Google weather Delhi',
  },
  {
    id: 6,
    slug: 'camera-vision',
    title: 'Camera & Vision Intelligence',
    engine: 'action',
    status: 'partial',
    tab: 'security',
    summary: 'Live camera vision, screenshot analysis, OCR document reading, QR/barcode helpers, object/plant/sign explanation, and visual grounding.',
    permissions: ['Camera', 'Accessibility Service'],
    features: [
      'Open camera, capture photo & analyze details',
      'Object/face/person identification (with user consent)',
      'QR code & barcode scanning helpers',
      'Document reader, OCR text extraction & photo translation',
      'Identify machines, plants, animals, road signs & surroundings',
      'Understand screen questions, inspect screenshots & find mistakes',
      'Live multimodal camera + voice conversation mode',
    ],
    testCommand: 'What is on my screen?',
  },
  {
    id: 7,
    slug: 'maps-location',
    title: 'Maps & Location',
    engine: 'action',
    status: 'intent-assisted',
    tab: 'personal',
    summary: 'Current GPS fix, shareable Google Maps links, Home/Office navigation, nearby hospitals/ATMs/restaurants, ETA/traffic & travel reminders.',
    permissions: ['Location'],
    features: [
      'Current location readout & shareable Google Maps link',
      'Directions to Home and Office',
      'Nearby hospital, petrol pump, restaurant, ATM, pharmacy & parking search',
      'Live traffic, navigation, distance, ETA & destination weather',
      'Trip planning, route stops, public transport & arrival reminders',
    ],
    testCommand: 'Navigate to home',
  },
  {
    id: 8,
    slug: 'alarms-routines',
    title: 'Alarm, Reminder & Daily Routine',
    engine: 'action',
    status: 'live',
    tab: 'routines',
    summary: 'Alarms, timers, stopwatches, daily/weekly/medicine/birthday reminders, to-do & shopping lists, calendar events & morning briefing.',
    permissions: ['Calendar', 'Notification Listener'],
    features: [
      'Set/turn off alarms, timers & stopwatch',
      'Daily, weekly, birthday, anniversary, meeting, medicine, water & sleep reminders',
      'Shopping list, to-do list, calendar events & today/tomorrow schedules',
      'Holiday lookup & automatic morning briefing',
    ],
    testCommand: 'Give me daily briefing',
  },
  {
    id: 9,
    slug: 'music-entertainment',
    title: 'Music & Entertainment',
    engine: 'action',
    status: 'intent-assisted',
    tab: 'apps',
    summary: 'Media play/pause/next/prev, volume, YouTube/YouTube Music/Spotify/podcast/radio launch, song meanings, movies, jokes, stories & news.',
    permissions: [],
    features: [
      'Play/pause/next/previous track & volume control',
      'Open/search YouTube, YouTube Music, Spotify, podcasts & radio',
      'Song info, lyrics/meaning explanations',
      'Movie recommendations, jokes, stories, news & video summaries',
    ],
    testCommand: 'Execute my routine',
  },
  {
    id: 10,
    slug: 'smart-home',
    title: 'Smart Home Control',
    engine: 'action',
    status: 'needs-config',
    tab: 'ecosystem',
    summary: 'MQTT / Home Assistant / Webhook connector for bulbs, fans, AC, TV, locks, plugs, curtains, cameras, sensors, and arriving/leaving routines.',
    permissions: ['Location'],
    features: [
      'Smart bulb, fan, AC, TV, door lock, speaker, plug & curtains control',
      'Smart camera feed & room temperature view',
      'Home security, motion, door & water-leak alert hooks',
      'Room-by-room lights & voice arriving/leaving routines via HA/Webhook/MQTT',
    ],
    testCommand: 'Turn on flashlight',
  },
  {
    id: 11,
    slug: 'ai-brain',
    title: 'AI Brain & Intelligence',
    engine: 'brain',
    status: 'live',
    tab: 'brain',
    summary: 'Multi-provider reasoning, math, coding, debugging, doc drafting (PDF/DOCX/XLSX/PPTX/resume/email), translation, RAG memory & delegation.',
    permissions: [],
    features: [
      'Chat, reasoning, problem solving & offline math engine',
      'Coding, debugging, Android/web development assistant',
      'PDF/Excel/Word/PPT/Resume/Email/Letter creation & analysis',
      'Hindi ↔ English translation & long document summarization',
      'Continuous memory, multi-agent delegation & adaptive responses',
    ],
    testCommand: 'Create my resume',
  },
  {
    id: 12,
    slug: 'office-business',
    title: 'Office & Business Management',
    engine: 'brain',
    status: 'partial',
    tab: 'intel',
    summary: 'Daily reports, attendance/manpower drafts, recruitment posters & scripts, salary/incentive/GST math, invoices, OTR/rider & client tracking.',
    permissions: ['Storage'],
    features: [
      'Attendance, employee lookup & manpower tracking',
      'Recruitment pipeline, candidate drafts, interviews, WhatsApp/HR outreach & hiring poster',
      'Salary/incentive calculators, Excel reports, OTR & rider performance analysis',
      'Client database, invoice PDF/HTML generator, payment reminders & revenue summaries',
    ],
    testCommand: 'Make my daily report',
  },
  {
    id: 13,
    slug: 'file-documents',
    title: 'File & Document Management',
    engine: 'action',
    status: 'live',
    tab: 'device',
    summary: 'Offline file manager, PDF/DOCX/XLSX/PPTX reader & PDF/DOCX/XLSX generator, ZIP archiving, duplicate hash detection, share & Drive backup.',
    permissions: ['Storage'],
    features: [
      'Search, open, read & summarize PDFs; create PDF/DOCX/XLSX files',
      'Excel formula generation & sheet cleanup helpers',
      'Image-to-PDF / PDF-to-image workflows & safe ZIP extraction',
      'Rename, organize, duplicate detection, share, downloads & Drive backup',
    ],
    testCommand: 'Analyze this PDF',
  },
  {
    id: 14,
    slug: 'social-media',
    title: 'Social Media Automation',
    engine: 'action',
    status: 'partial',
    tab: 'apps',
    summary: 'Instagram/YouTube/Facebook/Telegram drafts, reel scripts, captions, hashtags, trending topics, content calendar & official API publishing.',
    permissions: ['Accessibility Service'],
    features: [
      'Instagram posts, captions, hashtags, reel scripts & reel ideas',
      'YouTube titles, descriptions & thumbnail prompts',
      'Facebook posts, Telegram messages & comment reply drafts',
      'Content calendar, scheduling, analytics & trending topic scans',
      'Video/image prompt generation',
    ],
    testCommand: 'Make a hiring poster',
  },
  {
    id: 15,
    slug: 'security-privacy',
    title: 'Security & Privacy',
    engine: 'action',
    status: 'live',
    tab: 'security',
    summary: 'Voice/PIN/biometric lock gates, Sentinel confirmations, permission dashboard, private vault, audit logs, SOS trigger & encryption.',
    permissions: ['Device Admin / Screen Lock', 'Microphone', 'Location'],
    features: [
      'Voiceprint, PIN, fingerprint & face authentication gates',
      'Mandatory confirmation prompts for sensitive/remote commands',
      'Private files/app lock, privacy mode & guest mode',
      'Permission dashboard, suspicious-alert & device activity audit logs',
      'Emergency SOS trigger & local encrypted Keystore storage',
    ],
    testCommand: 'Find my phone',
  },
  {
    id: 16,
    slug: 'accessibility-handsfree',
    title: 'Accessibility & Hands-Free Control',
    engine: 'action',
    status: 'live',
    tab: 'device',
    summary: 'Full voice-controlled phone operation via AccessibilityService: screen reader, live captions, typing, scrolling, clicking & gestures.',
    permissions: ['Accessibility Service', 'Microphone'],
    features: [
      'Full voice-controlled phone navigation & settings',
      'Read screen text aloud, live captions & large-text support',
      'Voice typing, scrolling, clicking, copy/paste & gesture control',
      'Switch Access compatible HUD actions',
    ],
    testCommand: 'Take a screenshot',
  },
  {
    id: 17,
    slug: 'travel-assistant',
    title: 'Travel & Personal Assistant',
    engine: 'brain',
    status: 'intent-assisted',
    tab: 'personal',
    summary: 'Flight/train/bus/hotel search prep, itineraries, packing checklists, fuel & travel budgets, currency conversion, translation & SOS location.',
    permissions: ['Location'],
    features: [
      'Flight, train, bus, hotel & restaurant search assistance',
      'Budget, itinerary, weather forecast & packing checklist',
      'Currency conversion, translation, hotel address & travel reminders',
      'Traffic alerts, fuel calculator, nearby tourist places & trip summaries',
    ],
    testCommand: 'Navigate to home',
  },
  {
    id: 18,
    slug: 'shopping-finance',
    title: 'Shopping & Finance',
    engine: 'brain',
    status: 'partial',
    tab: 'personal',
    summary: 'Product/price comparisons, shopping lists, order tracking, monthly expenses, budgets, savings goals, EMI/Loan/GST math & bank alert reading.',
    permissions: ['Notification Listener'],
    features: [
      'Product & price comparison, shopping lists & order tracking prep',
      'Monthly expense tracking, budgets, income/expense reports & savings goals',
      'EMI, Loan, GST & percentage calculators',
      'Bill reminders & read bank transaction notifications with strict payment confirmation',
    ],
    testCommand: 'Make my daily report',
  },
  {
    id: 19,
    slug: 'developer-automation',
    title: 'Developer & Advanced Automation',
    engine: 'action',
    status: 'live',
    tab: 'upgrade',
    summary: 'Accessibility UI grounding, form prep, multi-step workflows, rules engine, custom shortcuts, SQLite/cloud sync, plugins & offline/online routing.',
    permissions: ['Accessibility Service', 'Overlay'],
    features: [
      'UI element recognition, screen grounding & app-to-app workflows',
      'Form filling prep, multi-step task queue & retry backoff',
      'Custom voice commands, shortcuts, scheduled & event-based rules',
      'API integration hub, SQLite + Drive sync & plugin registry',
      'Dual-mode offline command + online AI research routing',
    ],
    testCommand: 'Start offline mode',
  },
  {
    id: 20,
    slug: 'advanced-jarvis',
    title: 'Advanced JARVIS Features',
    engine: 'brain',
    status: 'live',
    tab: 'agents',
    summary: 'Long-term memory, personal knowledge base, 9 core + 6 specialist agents, agent-to-agent pipelines, self-checking & offline/online switching.',
    permissions: ['Microphone', 'Overlay'],
    features: [
      'Long-term memory, user preferences & personal knowledge base',
      'Specialized agents: Web, Coding, File, Phone, Social & Business',
      'Agent-to-agent task planning, handoffs & self-checking',
      'Voice styles, proactive briefings & custom wake word',
      'Local offline / online model switching & paired-device sync',
    ],
    testCommand: 'Remember this: office gate code 1234',
  },
  {
    id: 21,
    slug: 'core-voice-registry',
    title: 'Built-in Core Voice Command Registry (20 Commands)',
    engine: 'voice',
    status: 'live',
    tab: 'voice',
    summary: 'All 20 out-of-the-box voice commands mapped and unit-tested directly inside the Command Router.',
    permissions: ['Microphone'],
    features: [
      '1. Hello Jarvis · 2. Open WhatsApp · 3. Call [Name] · 4. Send message to [Name]',
      '5. Read my notifications · 6. Turn on flashlight · 7. Find my phone · 8. Navigate to home',
      '9. Make my daily report · 10. Search on Google · 11. Create my resume · 12. Analyze this PDF',
      '13. Take a screenshot · 14. Start screen recording · 15. What is on my screen?',
      '16. Remember this · 17. Make a hiring poster · 18. Start offline mode',
      '19. Give me daily briefing · 20. Execute my routine',
    ],
    testCommand: 'Hello Jarvis',
  },
];

export const CORE_VOICE_COMMANDS: CoreVoiceCommandSpec[] = [
  { id: 1, phrase: 'Hello Jarvis', expectedKind: 'greeting', moduleId: 1, actionSummary: 'Activate assistant with instant reply' },
  { id: 2, phrase: 'Open WhatsApp', expectedKind: 'openApp', moduleId: 2, actionSummary: 'Launch WhatsApp' },
  { id: 3, phrase: 'Call Waseem Sir', expectedKind: 'call', moduleId: 3, actionSummary: 'Search contact & place/confirm call' },
  { id: 4, phrase: 'Send message to Rahul hi', expectedKind: 'whatsapp', moduleId: 4, actionSummary: 'Compose WhatsApp message draft' },
  { id: 5, phrase: 'Read my notifications', expectedKind: 'readNotifications', moduleId: 4, actionSummary: 'Read active notifications aloud' },
  { id: 6, phrase: 'Turn on flashlight', expectedKind: 'torch', moduleId: 2, actionSummary: 'Toggle device torch ON' },
  { id: 7, phrase: 'Find my phone', expectedKind: 'findPhone', moduleId: 15, actionSummary: 'Play loud locator chime & alert' },
  { id: 8, phrase: 'Navigate to home', expectedKind: 'navigate', moduleId: 7, actionSummary: 'Open Google Maps navigation to Home' },
  { id: 9, phrase: 'Make my daily report', expectedKind: 'dailyReport', moduleId: 12, actionSummary: 'Generate PDF & text Daily Report' },
  { id: 10, phrase: 'Search on Google weather Delhi', expectedKind: 'search', moduleId: 5, actionSummary: 'Google Search + spoken summary' },
  { id: 11, phrase: 'Create my resume', expectedKind: 'createResume', moduleId: 11, actionSummary: 'Generate Resume PDF & DOCX draft' },
  { id: 12, phrase: 'Analyze this PDF', expectedKind: 'analyzePdf', moduleId: 13, actionSummary: 'Read & summarize PDF from files' },
  { id: 13, phrase: 'Take a screenshot', expectedKind: 'localScreenshot', moduleId: 2, actionSummary: 'Capture screen image inline' },
  { id: 14, phrase: 'Start screen recording', expectedKind: 'screenRecord', moduleId: 2, actionSummary: 'Trigger screen recording assist' },
  { id: 15, phrase: 'What is on my screen?', expectedKind: 'screen', moduleId: 6, actionSummary: 'Explain screen via Accessibility/Vision' },
  { id: 16, phrase: 'Remember this: office gate code 1234', expectedKind: 'remember', moduleId: 20, actionSummary: 'Save fact to long-term memory' },
  { id: 17, phrase: 'Make a hiring poster', expectedKind: 'hiringPoster', moduleId: 12, actionSummary: 'Generate SVG poster & hiring draft' },
  { id: 18, phrase: 'Start offline mode', expectedKind: 'setBrainMode', moduleId: 19, actionSummary: 'Switch Brain to offline command engine' },
  { id: 19, phrase: 'Give me daily briefing', expectedKind: 'morningBriefing', moduleId: 8, actionSummary: 'Deliver morning/daily briefing' },
  { id: 20, phrase: 'Execute my routine', expectedKind: 'executeRoutine', moduleId: 8, actionSummary: 'Run saved workflow routine' },
];

export function loadEnabledUltraModules(): Record<string, boolean> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function isUltraModuleEnabled(slug: string): boolean {
  const map = loadEnabledUltraModules();
  return map[slug] !== false;
}

export function setUltraModuleEnabled(slug: string, enabled: boolean): Record<string, boolean> {
  const next = { ...loadEnabledUltraModules(), [slug]: enabled };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage failures */
  }
  return next;
}
