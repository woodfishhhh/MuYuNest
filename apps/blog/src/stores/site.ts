import { defineStore } from "pinia";
import { supportsContentLayout } from "@/utils/responsive";

export type SiteMode = "home" | "blog" | "author" | "friend" | "works" | "reading";
export type SitePanelMode = Exclude<SiteMode, "reading">;
export type WorksViewMode = "orbit" | "case";
export type HomeExperience = "collect" | "roam";

interface SiteState {
  mode: SiteMode;
  isFocusing: boolean;
  activePostSlug: string | null;
  blogScrollTop: number;
  cubeStep: number;
  worksViewMode: WorksViewMode;
  pendingWorksViewMode: WorksViewMode | null;
  focusedWorkSlug: string | null;
  inspectedWorkSlug: string | null;
  commandPaletteOpen: boolean;
  homeExperience: HomeExperience;
  hasHomeExperienceChoice: boolean;
}

export const useSiteStore = defineStore("site", {
  state: (): SiteState => ({
    mode: "home",
    isFocusing: false,
    activePostSlug: null,
    blogScrollTop: 0,
    cubeStep: 0,
    worksViewMode: "orbit",
    pendingWorksViewMode: null,
    focusedWorkSlug: null,
    inspectedWorkSlug: null,
    commandPaletteOpen: false,
    homeExperience: "roam",
    hasHomeExperienceChoice: false,
  }),
  actions: {
    syncHomeExperience(width: number) {
      if (!this.hasHomeExperienceChoice) {
        this.homeExperience = supportsContentLayout(width) ? "collect" : "roam";
      }
    },
    setHomeExperience(experience: HomeExperience) {
      this.homeExperience = experience;
      this.hasHomeExperienceChoice = true;
    },
    setPanelMode(mode: SitePanelMode) {
      this.mode = mode;
      this.isFocusing = false;
      this.activePostSlug = null;
      if (mode === "works") {
        this.worksViewMode = "orbit";
        this.pendingWorksViewMode = null;
      } else {
        this.pendingWorksViewMode = null;
        this.focusedWorkSlug = null;
        this.inspectedWorkSlug = null;
      }
    },
    syncRouteMode(mode: SitePanelMode) {
      const wasWorks = this.mode === "works";
      this.mode = mode;
      if (mode !== "home") {
        this.isFocusing = false;
      }
      this.activePostSlug = null;
      if (mode === "works") {
        if (this.pendingWorksViewMode) {
          this.worksViewMode = this.pendingWorksViewMode;
          this.pendingWorksViewMode = null;
        } else if (!wasWorks) {
          this.worksViewMode = "orbit";
        }
      } else {
        this.pendingWorksViewMode = null;
        this.focusedWorkSlug = null;
        this.inspectedWorkSlug = null;
      }
    },
    goHome() {
      this.setPanelMode("home");
    },
    goBlog() {
      this.setPanelMode("blog");
    },
    setBlogScrollTop(scrollTop: number) {
      this.blogScrollTop = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
    },
    goAuthor() {
      this.setPanelMode("author");
    },
    goFriend() {
      this.setPanelMode("friend");
    },
    goWorks(preferredView?: WorksViewMode) {
      this.setPanelMode("works");
      if (preferredView) {
        this.worksViewMode = preferredView;
        this.pendingWorksViewMode = preferredView;
      }
    },
    setWorksViewMode(mode: WorksViewMode) {
      this.worksViewMode = mode;
      this.pendingWorksViewMode = null;
    },
    setFocusedWork(slug: string | null) {
      this.focusedWorkSlug = slug;
    },
    inspectWork(slug: string | null) {
      this.inspectedWorkSlug = slug;
      if (slug) this.focusedWorkSlug = slug;
    },
    setCommandPaletteOpen(open: boolean) {
      this.commandPaletteOpen = open;
    },
    enterReading(slug: string) {
      this.mode = "reading";
      this.isFocusing = false;
      this.activePostSlug = slug;
    },
    closeReading() {
      this.mode = "blog";
      this.activePostSlug = null;
    },
    enterFocus() {
      this.isFocusing = true;
    },
    exitFocus() {
      this.isFocusing = false;
    },
    triggerStep() {
      this.cubeStep += 1;
    },
  },
});
