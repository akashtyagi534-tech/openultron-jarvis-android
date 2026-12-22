export type Platform = 'youtube' | 'instagram';

export type DraftStatus = 'draft' | 'queued' | 'approved' | 'rejected' | 'published' | 'failed';

/** One post waiting for the user. Nothing publishes unless status is 'approved'. */
export type Draft = {
  id: string;
  createdAt: number;
  topic: string;
  title: string;
  script: string;
  description: string;
  tags: string[];
  caption: string;
  thumbnailIdea: string;
  platforms: Platform[];
  videoUrl: string;
  status: DraftStatus;
  result: string;
  error: string;
};

export type SocialAudit = {
  ts: number;
  draftId: string;
  action: string;
  detail: string;
};
