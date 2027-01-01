/** What a merge would do, as the review screen lists it. Ids are the backup file's own. */
export interface PlanItem {
  id: number;
  title: string;
  detail: string;
}

export interface PlanDifference {
  label: string;
  yours: string;
  backup: string;
}

export interface PlanSetting extends PlanDifference {
  key: string;
  /** Whether the backup's value is used unless the person picks otherwise. */
  take: boolean;
}

export interface RestorePlan {
  bags: {
    new: PlanItem[];
    changed: (PlanItem & { differences: PlanDifference[] })[];
    notes: (PlanItem & { notes: string[] })[];
    same: number;
  };
  orders: { new: PlanItem[]; same: number };
  subscriptions: { new: PlanItem[]; same: number };
  settings: PlanSetting[];
  lists: { label: string; names: string[]; standalone?: string[] }[];
  problems: { title: string; reason: string }[];
}

export interface RestoreChoices {
  /** New items to leave out, and bags whose new notes to leave out. */
  skip?: { bags?: number[]; orders?: number[]; subscriptions?: number[]; notes?: number[] };
  /** Bags to overwrite with the backup's version. */
  update?: number[];
  settings?: Record<string, boolean>;
}
