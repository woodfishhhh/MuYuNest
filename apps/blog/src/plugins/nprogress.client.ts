import { installNprogress } from "@/utils/nprogress";

export default defineNuxtPlugin(() => {
  installNprogress(useRouter());
});
