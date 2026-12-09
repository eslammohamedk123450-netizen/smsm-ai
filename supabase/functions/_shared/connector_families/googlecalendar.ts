// Google Calendar: the bridge between the card's field names and this vendor's published property names.
//
// The card says guests and title because that is what a person reads. The vendor's event schema
// says attendees and summary. The bridge is declared here, once, for the one slug it was reviewed
// against; a different calendar slug starts with no mapping.
export const FAMILY = "googlecalendar" as const;

export const SLUG_FIELD_MAPPINGS: Record<string, Record<string, string>> = {
  GOOGLECALENDAR_CREATE_EVENT: {
    guests: "attendees",
    title: "summary",
  },
};
