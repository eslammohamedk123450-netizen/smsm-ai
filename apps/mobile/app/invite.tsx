import InviteLandingScreen from "../src/features/invites/InviteLandingScreen";

// The canonical invite door: /invite?code=XXXXXXXXXX. It is a real file in the export, so a HEAD
// request on it answers 200 and a bot can check the page exists before offering the link.
export default InviteLandingScreen;
