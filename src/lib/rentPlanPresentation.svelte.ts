import type { CommuteSettings } from '$lib/commute';
import type { ListingCommute } from '$lib/searchLinks';
import { computeBudget } from '$lib/budget';
import { RentPlanWorkspace, type ComparisonResult } from '$lib/appState.svelte';
import { MAX_COMPARISON_ENTRIES, type ComparisonEntry } from '$lib/compare/comparisonSet.svelte';
import type { Budget, City, CitySuggestion, NearbyPlace } from '$lib/types';
import { computeSpendingRoom, rentCeiling, type PlanningOptions } from '$lib/planning';
import {
  commuteJobFor,
  jobTitle,
  MAX_SAVED_JOBS,
  sameJobLocation,
  type SavedJob,
  type SavedJobInput
} from '$lib/jobs';
import { cityIdentity } from '$lib/cityIdentity';

/**
 * Presentation seam for the primary rent-planning flow.
 *
 * The workspace owns city resolution, comparison membership, persistence, and
 * URL restoration. This module adds the state the route needs to present that
 * work coherently: the active city, its rent target, intent-specific pending
 * state, and explicit map-focus requests.
 */
export class RentPlanPresentation {
  private readonly workspace: RentPlanWorkspace;
  private mapFocusRequestValue = $state(0);

  constructor(workspace: RentPlanWorkspace = new RentPlanWorkspace()) {
    this.workspace = workspace;
  }

  get commute(): CommuteSettings {
    return this.workspace.commute;
  }

  commuteForCity(name: string | null): CommuteSettings {
    return this.workspace.commuteForCity(name);
  }

  setCommute(settings: CommuteSettings, name: string | null = this.selectedName): void {
    this.workspace.setCommute(settings, name);
  }

  get salary(): number | null {
    return this.workspace.salary;
  }

  get options(): PlanningOptions {
    return this.workspace.options;
  }

  get actualTakeHomeMonthly(): number | null {
    return this.workspace.actualTakeHomeMonthly;
  }

  get spendingRoom() {
    return this.budget && this.activeCity
      ? computeSpendingRoom(this.budget, this.activeCity, this.options, this.actualTakeHomeMonthly)
      : null;
  }

  setOptions(options: PlanningOptions): void {
    this.workspace.setOptions(options);
  }

  setActualTakeHome(value: number | null): void {
    this.workspace.setActualTakeHome(value);
  }

  setComparisonActualTakeHome(name: string, value: number | null): boolean {
    return this.workspace.setComparisonActualTakeHome(name, value);
  }

  setComparisonExpenses(name: string, value: number | null): boolean {
    return this.workspace.setComparisonExpenses(name, value);
  }

  get activeCity(): City | null {
    return this.workspace.selected;
  }

  get selectedName(): string | null {
    return this.workspace.selectedName;
  }

  get cities(): City[] {
    return this.workspace.cities;
  }

  get comparisonCities(): City[] {
    return this.workspace.compareCities;
  }

  get comparisonNames(): string[] {
    return this.workspace.compareNames;
  }

  get comparisonEntries(): readonly ComparisonEntry[] {
    return this.workspace.compareEntries;
  }

  get comparisonLimit(): number {
    return MAX_COMPARISON_ENTRIES;
  }

  get comparisonFull(): boolean {
    return this.comparisonNames.length >= this.comparisonLimit;
  }

  get looking(): boolean {
    return this.workspace.looking;
  }

  get pendingName(): string | null {
    return this.workspace.pendingName;
  }

  get pendingComparisonNames(): string[] {
    return this.workspace.pendingComparisonNames;
  }

  get budget(): Budget | null {
    return this.salary == null ? null : computeBudget(this.salary, this.activeCity ?? undefined);
  }

  get rentTarget(): number | null {
    return this.budget ? rentCeiling(this.budget, this.options, this.actualTakeHomeMonthly) : null;
  }

  rentTargetForCity(city: City): number | null {
    if (this.salary == null) return null;
    return rentCeiling(
      computeBudget(this.salary, city),
      this.options,
      city.name === this.selectedName ? this.actualTakeHomeMonthly : null
    );
  }

  get mapFocusRequest(): number {
    return this.mapFocusRequestValue;
  }

  setSalary(value: number | null): void {
    this.workspace.setSalary(value);
  }

  chooseCity(suggestion: CitySuggestion): Promise<string> {
    return this.workspace.chooseCity(suggestion);
  }

  exploreCities(): void {
    this.workspace.clearActiveCity();
  }

  /** Select a known city without requesting a second map focus pass. */
  selectCity(name: string): boolean {
    return this.workspace.selectCity(name);
  }

  /** Select a comparison row and ask the map to focus the newly active city. */
  selectComparisonCity(name: string): boolean {
    const selected = this.workspace.selectCity(name);
    if (selected) this.requestMapFocus();
    return selected;
  }

  requestMapFocus(): void {
    this.mapFocusRequestValue += 1;
  }

  addComparison(input: string): ComparisonResult;
  addComparison(input: CitySuggestion): Promise<ComparisonResult>;
  addComparison(input: string | CitySuggestion): ComparisonResult | Promise<ComparisonResult> {
    return this.workspace.addComparison(input);
  }

  removeComparison(name: string): boolean {
    return this.workspace.removeComparison(name);
  }

  get jobs(): readonly SavedJob[] {
    return this.workspace.jobs;
  }

  get jobsFull(): boolean {
    return this.workspace.jobs.length >= MAX_SAVED_JOBS;
  }

  jobById(id: string | null | undefined): SavedJob | null {
    return this.workspace.jobById(id);
  }

  /** The saved job at this address, if any. */
  jobAt(place: { lat: number; lng: number } | null | undefined): SavedJob | null {
    if (!place) return null;
    return this.workspace.jobs.find((job) => sameJobLocation(job, place)) ?? null;
  }

  saveJob(input: SavedJobInput): SavedJob | null {
    return this.workspace.saveJob(input);
  }

  updateJob(
    id: string,
    patch: Partial<Pick<SavedJob, 'salary' | 'maximum' | 'rushHour' | 'place' | 'name'>>
  ): SavedJob | null {
    return this.workspace.updateJob(id, patch);
  }

  removeJob(id: string): boolean {
    return this.workspace.removeJob(id);
  }

  addComparisonToJob(input: CitySuggestion, jobId: string): Promise<ComparisonResult> {
    return this.workspace.addComparisonToJob(input, jobId);
  }

  /** The saved job a compared town is filed under, if that job still exists. */
  comparisonJob(name: string): SavedJob | null {
    const key = cityIdentity(name);
    const entry = this.workspace.compareEntries.find(
      (item) => cityIdentity(item.city.name) === key
    );
    return this.workspace.jobById(entry?.jobId);
  }

  /** The saved job a city is a commute to: the one it's filed under, else the nearest in range. */
  commuteJob(city: { name: string; lat?: number; lng?: number }): SavedJob | null {
    return commuteJobFor(this.workspace.jobs, city, this.comparisonJob(city.name));
  }

  /**
   * The drive to hand listing sites for a city: the commute destination entered
   * on its own page, else a saved job it's a commute to. `to` names where.
   */
  listingCommute(city: {
    name: string;
    lat?: number;
    lng?: number;
  }): { commute: ListingCommute; to: string } | null {
    const own = this.commuteForCity(city.name);
    if (own.destination) {
      // The city page times drives without traffic, so Zillow gets off-peak too.
      return {
        commute: { ...own.destination, maximum: own.maximum, rushHour: false },
        to: own.destination.label.split(',')[0].trim() || own.destination.label
      };
    }
    const job = this.commuteJob(city);
    if (!job) return null;
    const title = jobTitle(job);
    return {
      commute: {
        label: job.label,
        lat: job.lat,
        lng: job.lng,
        maximum: job.maximum,
        rushHour: job.rushHour
      },
      to: job.name || job.place ? `your ${title}` : title
    };
  }

  clearComparison(): void {
    this.workspace.clearComparison();
  }

  setComparisonSalary(name: string, value: number): boolean {
    return this.workspace.setComparisonSalary(name, value);
  }

  isComparing(name: string): boolean {
    return this.workspace.isComparing(name);
  }

  isComparisonPending(name: string): boolean {
    return this.workspace.isComparisonPending(name);
  }

  cityByName(name: string): City | null {
    return this.workspace.cityByName(name);
  }

  checkRent(place: Omit<NearbyPlace, 'miles'>, signal: AbortSignal): Promise<void> {
    return this.workspace.checkRent(place, signal);
  }

  buildSearch(salaryOverride?: number | null): string {
    return this.workspace.buildSearch(salaryOverride);
  }

  buildHref(pathname: string): string {
    return this.workspace.buildHref(pathname);
  }

  hydrateFromSearch(search: URLSearchParams): boolean {
    return this.workspace.hydrateFromSearch(search);
  }

  applyUrlNavigation(search: URLSearchParams): void {
    this.workspace.applyUrlNavigation(search);
  }

  restoreSession(): void {
    this.workspace.restoreSession();
  }

  flushPersistence(): void {
    this.workspace.flushPersistence();
  }
}

export const rentPlanPresentation = new RentPlanPresentation();
