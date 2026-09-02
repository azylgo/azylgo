export type PrivateUploadRegistrationState = "registered" | "absent" | "conflict";

export async function compensatePrivateUpload(
  registrationState: () => Promise<PrivateUploadRegistrationState>,
  deleteObject: () => Promise<void>,
): Promise<"deleted" | "retained"> {
  try {
    if (await registrationState() !== "absent") return "retained";
    await deleteObject();
    return "deleted";
  } catch {
    // An unavailable or conflicting authoritative read can never prove that the
    // database did not commit. Retaining the private object avoids data loss.
    return "retained";
  }
}
