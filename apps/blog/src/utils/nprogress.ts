import NProgress from "nprogress";
import type { Router } from "vue-router";

export function installNprogress(router: Router) {
  NProgress.configure({ showSpinner: false, speed: 350, minimum: 0.08, trickleSpeed: 200 });
  let lastRoutePath = "";
  router.beforeEach((to) => {
    if (to.path !== lastRoutePath) NProgress.start();
  });
  router.afterEach((to) => {
    lastRoutePath = to.path;
    NProgress.done();
  });
  router.onError(() => NProgress.done());
}
