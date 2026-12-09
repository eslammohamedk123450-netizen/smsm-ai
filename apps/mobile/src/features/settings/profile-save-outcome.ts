export type ProfileSaveTone = "success" | "warning" | "error";

export interface ProfileSaveOutcome {
  tone: ProfileSaveTone;
  message: string;
}

export interface ProfileSaveInput {
  authError: unknown;
  profileError: unknown;
  isArabic: boolean;
}

/**
 * Two writes happen on a name change: the account name (auth metadata, which is
 * what the app displays) and the profile record. Only the first one decides
 * whether the name changed; a failed record sync is reported as a sync problem,
 * not as a failed rename.
 */
export function describeProfileSaveOutcome(input: ProfileSaveInput): ProfileSaveOutcome {
  if (input.authError) {
    return {
      tone: "error",
      message: input.isArabic ? "تعذر تحديث الاسم. حاول مرة أخرى." : "Could not update your name. Try again.",
    };
  }
  if (input.profileError) {
    return {
      tone: "warning",
      message: input.isArabic
        ? "تم تحديث اسم حسابك، لكن تعذرت مزامنته مع ملفك الشخصي. احفظ مرة أخرى لتكتمل المزامنة."
        : "Your account name was updated, but it could not be synced to your profile record. Save again to finish the sync.",
    };
  }
  return {
    tone: "success",
    message: input.isArabic ? "تم تحديث اسم الحساب." : "Account name updated.",
  };
}
