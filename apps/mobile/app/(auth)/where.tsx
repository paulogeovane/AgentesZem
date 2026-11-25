import { Redirect } from "expo-router";

/** The old "Onde fica o seu workspace?" (the Cloud or one's own server): only one's own server now, its address. */
export default function Where() {
  return <Redirect href="/server" />;
}
