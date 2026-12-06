import { installAnalytics } from "@/utils/analytics";

export default defineNuxtPlugin((nuxtApp) => {
  installAnalytics(useRouter(), (start) => {
    nuxtApp.hook("app:mounted", start);
  });
});
