"use client";

import { FormEvent, MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Download, Info, Plus, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import type { TechCard, TechEra, TechTree, UnitClass } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { useFeedback } from "@/components/FeedbackProvider";
import { CommandPanel, CommandShell, LoadingSpinner, SectionHeader, TacticalButton } from "@/components/command";
import type { DoctrineModifier, DoctrineModifierType, DoctrineTarget } from "@/lib/doctrines";
import { doctrineModifiersFromCard } from "@/lib/doctrines";
import type { GeneralTemplate } from "@/lib/generals";

type TechPayload = {
  trees: TechTree[];
  eras: TechEra[];
  unit_eras: TechEra[];
  sections: string[];
  unit_sections: string[];
  resourceKeys: string[];
  cards: TechCard[];
  units: UnitClass[];
  assigned_tree_id: string | null;
  researched: string[];
  unlocked_units: string[];
  approved_vehicle_models: string[];
};

type Viewport = { zoom: number; x: number; y: number };

const defaultSections = ["Autocannons", "Light Cannons", "Medium Cannons", "Heavy Cannons", "Howitzers", "Special techs", "Doctrines"];
const defaultUnitSections = ["Light Classes", "Medium Classes", "Heavy Classes", "Superheavy Classes", "Utility Vehicles", "Towed/Infantry guns/artillery"];
const defaultResources = ["bp", "rp", "gold", "fuel", "currency", "tungsten", "uranium"];
const validResourceSet = new Set(defaultResources);
const defaultViewport: Viewport = { zoom: 1, x: 24, y: 24 };
const TECH_TREE_MIN_ZOOM = 0.45;
const TECH_TREE_MAX_ZOOM = 2.5;
const TECH_TREE_ZOOM_STEP = 0.08;
const doctrineModifierTypes: Array<{ value: DoctrineModifierType; label: string }> = [
  { value: "speed_kph", label: "Speed (kph)" },
  { value: "view_range_pixels", label: "View Range (pixels)" },
  { value: "fuel_consumption", label: "Fuel Consumption" },
  { value: "production_price", label: "Production price" },
  { value: "ship_hp", label: "Ship HP" },
  { value: "ship_damage", label: "Ship Damage" }
];
const doctrineTargets: Array<{ value: DoctrineTarget; label: string }> = [
  { value: "ground_all", label: "All ground units" },
  { value: "ships_all", label: "All ships" },
  { value: "specific_model", label: "Specific vehicle model/type" }
];

function emptyDraft(treeId: string, eraId: string, section: string) {
  return {
    id: "",
    tree_id: treeId,
    era: eraId,
    category: section,
    name: "",
    origin_country: "",
    description: "",
    tier: "Tier 1",
    penetration: "",
    costs: {} as Record<string, number>,
    doctrine_modifiers: [] as DoctrineModifier[],
    general_template: null as GeneralTemplate | null,
    x: undefined as number | undefined
  };
}

function emptyUnitDraft(treeId: string, eraId: string, section: string) {
  return {
    id: "",
    tree_id: treeId,
    era: eraId,
    section,
    name: "",
    origin_country: "",
    description: "",
    extra_info: "",
    tier: "Tier 1",
    required_tech_ids: [] as string[]
  };
}

function formatResource(name: string) {
  return name.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function uniqueById<T extends { id?: string | null }>(items: T[]) {
  const seen = new Set<string>();
  return items.filter((item, index) => {
    const key = item.id || `missing-id-${index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function priceEntries(card: TechCard) {
  const costs = {
    bp: Number(card.cost_bp ?? 0),
    rp: Number(card.cost_rp ?? 0),
    gold: Number(card.cost_gold ?? 0),
    fuel: Number(card.cost_fuel ?? 0),
    ...(card.costs ?? {})
  };
  return Object.entries(costs).filter(([key, value]) => validResourceSet.has(key) && Number(value) > 0);
}

function renderDescription(description?: string | null) {
  const raw = description ?? "";
  const escaped = raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .replace(/\[\[gold\]\](.*?)\[\[\/gold\]\]/g, '<span class="text-amber-300 font-bold">$1</span>')
    .replace(/\n/g, "<br />");
}

function penetrationText(description?: string | null) {
  const match = (description ?? "").match(/(?:penetration|pen)\s*:?\s*([0-9]+(?:\.[0-9]+)?\s*(?:mm|cm)?)/i);
  return match ? match[1] : null;
}

function cardPenetration(card: TechCard) {
  return card.penetration || penetrationText(card.description ?? card.special_features);
}

function doctrineModifierSummary(card: TechCard) {
  return doctrineModifiersFromCard(card).map((modifier) => {
    const type = doctrineModifierTypes.find((item) => item.value === modifier.type)?.label ?? modifier.type;
    const target = modifier.target === "specific_model" ? modifier.modelName ?? "specific model" : doctrineTargets.find((item) => item.value === modifier.target)?.label ?? modifier.target;
    const resource = modifier.type === "production_price" && modifier.resource ? ` ${formatResource(modifier.resource)}` : "";
    return `${type}${resource}: ${modifier.value > 0 ? "+" : ""}${modifier.value} (${target})`;
  });
}

function tierNumber(value: unknown) {
  const match = String(value ?? "").match(/\d+/);
  return match ? Number(match[0]) : 1;
}

export default function TechPage() {
  const { profile, token, loading } = useAuth();
  const { notify } = useFeedback();
  const [data, setData] = useState<TechPayload>({ trees: [], eras: [], unit_eras: [], sections: defaultSections, unit_sections: defaultUnitSections, resourceKeys: defaultResources, cards: [], units: [], approved_vehicle_models: [], assigned_tree_id: null, researched: [], unlocked_units: [] });
  const [activeView, setActiveView] = useState<"tech" | "units">("tech");
  const [selectedTree, setSelectedTree] = useState("monarchy");
  const [selectedEra, setSelectedEra] = useState("");
  const [draft, setDraft] = useState(emptyDraft("monarchy", "monarchy-era-1", defaultSections[0]));
  const [unitDraft, setUnitDraft] = useState(emptyUnitDraft("monarchy", "monarchy-units-era-1", defaultUnitSections[0]));
  const [showTechForm, setShowTechForm] = useState(false);
  const [showUnitForm, setShowUnitForm] = useState(false);
  const [selectedCard, setSelectedCard] = useState<TechCard | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<UnitClass | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [viewport, setViewport] = useState<Viewport>(defaultViewport);
  const [dragging, setDragging] = useState<{ x: number; y: number; start: Viewport } | null>(null);
  const [techMoveMode, setTechMoveMode] = useState(false);
  const [draggingTech, setDraggingTech] = useState<{ id: string; startClientX: number; startX: number } | null>(null);
  const [pendingTechPositions, setPendingTechPositions] = useState<Record<string, number>>({});
  const [textModal, setTextModal] = useState<null | { action: "add-era" | "add-unit-era" | "rename-tree" | "rename-era" | "rename-unit-era"; title: string; value: string; eraId?: string }>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<null | { url: string; blob: Blob; message: string }>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAdmin = profile?.role === "admin";
  const selectedTreeInfo = data.trees.find((tree) => tree.id === selectedTree) ?? data.trees[0] ?? null;
  const erasForTree = useMemo(() => data.eras.filter((era) => era.tree_id === selectedTree), [data.eras, selectedTree]);
  const unitErasForTree = useMemo(() => data.unit_eras.filter((era) => era.tree_id === selectedTree), [data.unit_eras, selectedTree]);
  const activeErasForTree = activeView === "units" ? unitErasForTree : erasForTree;
  const sections = activeView === "units" ? (data.unit_sections.length ? data.unit_sections : defaultUnitSections) : (data.sections.length ? data.sections : defaultSections);
  const resourceKeys = (data.resourceKeys.length ? data.resourceKeys : defaultResources).filter((resource) => validResourceSet.has(resource));
  const canResearchSelectedTree = profile?.role === "player" && data.assigned_tree_id === selectedTree;
  const isOtherTreePreview = profile?.role === "player" && Boolean(data.assigned_tree_id) && data.assigned_tree_id !== selectedTree;
  const viewportKey = `rts-tech-viewport:${selectedTree}:${selectedEra}`;

  async function load() {
    if (loading) return;
    const response = await fetch("/api/tech", { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
    const payload = await response.json();
    if (!response.ok) {
      notify({ tone: "error", title: "Tech load failed", detail: payload.error ?? "Could not load tech tree." });
      return;
    }
    const nextData: TechPayload = {
      trees: uniqueById(Array.isArray(payload.trees) ? payload.trees : []),
      eras: uniqueById(Array.isArray(payload.eras) ? payload.eras : []),
      unit_eras: uniqueById(Array.isArray(payload.unit_eras) ? payload.unit_eras : []),
      sections: Array.isArray(payload.sections) ? payload.sections : defaultSections,
      unit_sections: Array.isArray(payload.unit_sections) ? payload.unit_sections : defaultUnitSections,
      resourceKeys: Array.isArray(payload.resourceKeys) ? payload.resourceKeys : defaultResources,
      cards: uniqueById(Array.isArray(payload.cards) ? payload.cards : []),
      units: uniqueById(Array.isArray(payload.units) ? payload.units : []),
      approved_vehicle_models: Array.isArray(payload.approved_vehicle_models) ? payload.approved_vehicle_models : [],
      assigned_tree_id: payload.assigned_tree_id ?? null,
      researched: Array.isArray(payload.researched) ? payload.researched : [],
      unlocked_units: Array.isArray(payload.unlocked_units) ? payload.unlocked_units : []
    };
    setData(nextData);
    const treeId = selectedTree && nextData.trees.some((tree) => tree.id === selectedTree) ? selectedTree : nextData.assigned_tree_id ?? nextData.trees[0]?.id ?? "monarchy";
    const firstEra = nextData.eras.find((era) => era.tree_id === treeId)?.id ?? "";
    const firstUnitEra = nextData.unit_eras.find((era) => era.tree_id === treeId)?.id ?? "";
    setSelectedTree(treeId);
    setSelectedEra((current) => [...nextData.eras, ...nextData.unit_eras].some((era) => era.id === current && era.tree_id === treeId) ? current : activeView === "units" ? firstUnitEra : firstEra);
    setDraft((current) => ({ ...current, tree_id: treeId, era: current.era || firstEra }));
    setUnitDraft((current) => ({ ...current, tree_id: treeId, era: current.era || firstUnitEra }));
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  useEffect(() => {
    const saved = window.localStorage.getItem(viewportKey);
    setViewport(saved ? JSON.parse(saved) as Viewport : defaultViewport);
  }, [viewportKey]);

  useEffect(() => {
    window.localStorage.setItem(viewportKey, JSON.stringify(viewport));
  }, [viewport, viewportKey]);

  useEffect(() => {
    const eras = activeView === "units" ? unitErasForTree : erasForTree;
    if (!eras.some((era) => era.id === selectedEra)) {
      setSelectedEra(eras[0]?.id ?? "");
    }
  }, [activeView, erasForTree, selectedEra, unitErasForTree]);

  useEffect(() => () => {
    if (screenshotPreview?.url) URL.revokeObjectURL(screenshotPreview.url);
  }, [screenshotPreview]);

  const cardsForPage = useMemo(() => data.cards
    .filter((card) => card.tree_id === selectedTree && card.era === selectedEra)
    .sort((a, b) => (Number(a.x ?? 0) - Number(b.x ?? 0)) || a.name.localeCompare(b.name)), [data.cards, selectedEra, selectedTree]);
  const unitsForPage = useMemo(() => data.units
    .filter((unit) => unit.tree_id === selectedTree && unit.era === selectedEra)
    .sort((a, b) => tierNumber(a.tier) - tierNumber(b.tier) || (a.x ?? 0) - (b.x ?? 0) || a.name.localeCompare(b.name)), [data.units, selectedEra, selectedTree]);
  const requiredTechOptions = useMemo(() => data.cards
    .filter((card) => card.tree_id === unitDraft.tree_id)
    .sort((a, b) => tierNumber(a.tier ?? a.stats?.tier) - tierNumber(b.tier ?? b.stats?.tier) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name)), [data.cards, unitDraft.tree_id]);
  const selectedRequiredTechs = useMemo(() => unitDraft.required_tech_ids
    .map((id) => data.cards.find((card) => card.id === id))
    .filter((card): card is TechCard => Boolean(card)), [data.cards, unitDraft.required_tech_ids]);
  const contentWidth = useMemo(() => {
    const widestUnitRow = Math.max(1, ...sections.map((section) => unitsForPage.filter((unit) => unit.section === section).length));
    const widestTechX = Math.max(0, ...sections.flatMap((section) => cardsForPage.filter((card) => card.category === section).map((card, index) => techCardX(card, index))));
    const techWidth = 220 + widestTechX + 280;
    const unitWidth = 220 + widestUnitRow * 236 + 120;
    return Math.max(1500, activeView === "units" ? unitWidth : techWidth, 220 + activeErasForTree.length * 72);
  }, [activeErasForTree.length, activeView, cardsForPage, pendingTechPositions, sections, unitsForPage]);
  const contentHeight = useMemo(() => 92 + sections.length * 144 + 48, [sections.length]);

  useEffect(() => {
    setClampedViewport((current) => current);
  }, [contentWidth, contentHeight, selectedEra, selectedTree]);

  function setTree(treeId: string) {
    const era = (activeView === "units" ? data.unit_eras : data.eras).find((item) => item.tree_id === treeId);
    setSelectedTree(treeId);
    setSelectedEra(era?.id ?? "");
    setDraft((current) => ({ ...current, tree_id: treeId, era: era?.id ?? "" }));
    setUnitDraft((current) => ({ ...current, tree_id: treeId, era: era?.id ?? "" }));
  }

  function updateCost(resource: string, value: number) {
    setDraft((current) => {
      const costs = { ...current.costs };
      if (value > 0) costs[resource] = value;
      else delete costs[resource];
      return { ...current, costs };
    });
  }

  function addDoctrineModifier(type: DoctrineModifierType = "speed_kph") {
    const defaultTarget: DoctrineTarget = type === "ship_hp" || type === "ship_damage" ? "ships_all" : "ground_all";
    setDraft((current) => ({
      ...current,
      category: "Doctrines",
      doctrine_modifiers: [
        ...current.doctrine_modifiers,
        { id: crypto.randomUUID(), type, target: defaultTarget, value: 1, resource: type === "production_price" ? "bp" : null, modelName: null }
      ]
    }));
  }

  function updateDoctrineModifier(index: number, patch: Partial<DoctrineModifier>) {
    setDraft((current) => ({
      ...current,
      doctrine_modifiers: current.doctrine_modifiers.map((modifier, itemIndex) => {
        if (itemIndex !== index) return modifier;
        const next = { ...modifier, ...patch };
        if (patch.type) {
          next.target = patch.type === "ship_hp" || patch.type === "ship_damage" ? "ships_all" : "ground_all";
          next.resource = patch.type === "production_price" ? next.resource ?? "bp" : null;
        }
        if (next.target !== "specific_model") next.modelName = null;
        return next;
      })
    }));
  }

  function removeDoctrineModifier(index: number) {
    setDraft((current) => ({ ...current, doctrine_modifiers: current.doctrine_modifiers.filter((_, itemIndex) => itemIndex !== index) }));
  }

  function clampViewport(next: Viewport) {
    const node = treeRef.current;
    if (!node) return next;
    const padding = 72;
    const visibleWidth = node.clientWidth;
    const visibleHeight = node.clientHeight;
    const scaledWidth = contentWidth * next.zoom;
    const scaledHeight = contentHeight * next.zoom;
    const minX = Math.min(padding, visibleWidth - scaledWidth - padding);
    const minY = Math.min(padding, visibleHeight - scaledHeight - padding);
    return {
      zoom: next.zoom,
      x: Math.min(padding, Math.max(minX, next.x)),
      y: Math.min(padding, Math.max(minY, next.y))
    };
  }

  function setClampedViewport(next: Viewport | ((current: Viewport) => Viewport)) {
    setViewport((current) => clampViewport(typeof next === "function" ? next(current) : next));
  }

  function techCardX(card: TechCard, index: number) {
    const pending = pendingTechPositions[card.id];
    const raw = Number.isFinite(Number(pending)) ? pending : Number.isFinite(Number(card.x)) ? Number(card.x) : index * 236;
    return Math.max(0, raw);
  }

  function nextTechXForDraft(nextDraft = draft) {
    const row = data.cards.filter((card) =>
      card.tree_id === nextDraft.tree_id &&
      card.era === nextDraft.era &&
      card.category === nextDraft.category
    );
    const maxX = row.reduce((max, card, index) => Math.max(max, techCardX(card, index)), -236);
    return maxX + 236;
  }

  function patchDraft(patch: Partial<typeof draft>) {
    setDraft((current) => {
      const next = { ...current, ...patch };
      return current.id ? next : { ...next, x: nextTechXForDraft(next) };
    });
  }

  async function savePendingTechPositions() {
    const positions = Object.entries(pendingTechPositions).map(([id, x]) => ({ id, x: Math.max(0, Number(x) || 0) }));
    if (!positions.length) return;
    setBusy("save-tech-positions");
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "update-tech-positions", positions })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      notify({ tone: "error", title: "Tech positions failed", detail: payload.error ?? "Could not save tech positions." });
      setBusy("");
      return;
    }
    setPendingTechPositions({});
    await load();
    notify({ tone: "success", title: "Tech positions saved", detail: "Manual tech positions saved." });
    setBusy("");
  }

  function toggleTechMoveMode() {
    setTechMoveMode((current) => {
      const next = !current;
      if (current) {
        setDraggingTech(null);
        void savePendingTechPositions();
      } else {
        setDragging(null);
      }
      return next;
    });
  }

  function zoomFromWheel(deltaY: number, clientX?: number, clientY?: number) {
    if (techMoveMode) return;
    const node = treeRef.current;
    setClampedViewport((current) => {
      const nextZoom = Number(Math.min(TECH_TREE_MAX_ZOOM, Math.max(TECH_TREE_MIN_ZOOM, current.zoom + (deltaY > 0 ? -TECH_TREE_ZOOM_STEP : TECH_TREE_ZOOM_STEP))).toFixed(2));
      if (!node || clientX === undefined || clientY === undefined || nextZoom === current.zoom) {
        return { ...current, zoom: nextZoom };
      }
      const rect = node.getBoundingClientRect();
      const cursorX = clientX - rect.left;
      const cursorY = clientY - rect.top;
      const worldX = (cursorX - current.x) / current.zoom;
      const worldY = (cursorY - current.y) / current.zoom;
      return {
        zoom: nextZoom,
        x: cursorX - worldX * nextZoom,
        y: cursorY - worldY * nextZoom
      };
    });
  }

  useEffect(() => {
    const node = treeRef.current;
    if (!node) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      zoomFromWheel(event.deltaY, event.clientX, event.clientY);
    };
    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => node.removeEventListener("wheel", handleWheel);
  }, [contentWidth, contentHeight, techMoveMode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      if (tagName === "input" || tagName === "textarea" || tagName === "select" || target?.isContentEditable) return;
      if (showTechForm || showUnitForm || textModal || screenshotPreview) return;
      if (!isAdmin || activeView !== "tech" || event.key.toLowerCase() !== "m") return;
      event.preventDefault();
      toggleTechMoveMode();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeView, isAdmin, pendingTechPositions, screenshotPreview, showTechForm, showUnitForm, textModal, token]);

  function missingLowerTierTech(card: TechCard) {
    const tier = tierNumber(card.tier ?? card.stats?.tier);
    if (tier <= 1) return null;
    return data.cards.find((item) =>
      item.id !== card.id &&
      item.tree_id === card.tree_id &&
      item.era === card.era &&
      item.category === card.category &&
      tierNumber(item.tier ?? item.stats?.tier) < tier &&
      !data.researched.includes(item.id)
    ) ?? null;
  }

  function highlightGold() {
    const textarea = descriptionRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    if (start === end) return;
    const value = draft.description;
    const next = `${value.slice(0, start)}[[gold]]${value.slice(start, end)}[[/gold]]${value.slice(end)}`;
    setDraft({ ...draft, description: next });
  }

  async function saveTech(event: FormEvent) {
    event.preventDefault();
    setBusy("save-tech");
    const techPayload = {
      ...(draft.id ? { id: draft.id } : {}),
      tree_id: draft.tree_id,
      era: draft.era,
      category: draft.category,
      name: draft.name,
      origin_country: draft.origin_country,
      description: draft.description,
      tier: draft.tier,
      preset: draft.category,
      special_features: draft.description,
      penetration: draft.penetration || null,
      cost_bp: Number(draft.costs.bp ?? 0),
      cost_rp: Number(draft.costs.rp ?? 0),
      cost_gold: Number(draft.costs.gold ?? 0),
      cost_fuel: Number(draft.costs.fuel ?? 0),
      costs: Object.fromEntries(Object.entries(draft.costs).filter(([key, value]) => validResourceSet.has(key) && Number(value) > 0)),
      stats: {
        tier: draft.tier,
        section: draft.category,
        penetration: draft.penetration || undefined,
        unlock_kind: draft.category === "Doctrines" ? "doctrine" : undefined,
        doctrine_modifiers: draft.category === "Doctrines" ? draft.doctrine_modifiers : undefined,
        general_template: draft.category === "Doctrines" ? draft.general_template : undefined
      },
      prerequisites: [],
      x: draft.id ? draft.x : nextTechXForDraft()
    };
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(techPayload)
    });
    const payload = await response.json().catch(() => ({}));
    const detail = response.ok ? "Tech saved." : payload.error ?? "Could not save tech.";
    setMessage(detail);
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Tech saved" : "Tech save failed", detail });
    if (response.ok) {
      setShowTechForm(false);
      setDraft(emptyDraft(selectedTree, selectedEra, sections[0]));
      await load();
    }
    setBusy("");
  }

  async function research(card: TechCard) {
    if (!canResearchSelectedTree || card.tree_id !== data.assigned_tree_id) {
      const detail = "Players can only research their assigned ideology tech tree.";
      notify({ tone: "error", title: "Research blocked", detail });
      setMessage(detail);
      return;
    }
    setBusy(`research:${card.id}`);
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "research", cardId: card.id })
    });
    const payload = await response.json().catch(() => ({}));
    const detail = response.ok ? `${card.name} researched.` : payload.error ?? "Research failed.";
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Research complete" : "Research failed", detail });
    setMessage(detail);
    await load();
    setBusy("");
  }

  async function deleteTech(card: TechCard) {
    if (!window.confirm(`Delete ${card.name}?`)) return;
    setBusy(`delete:${card.id}`);
    await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "delete", cardId: card.id })
    });
    await load();
    setBusy("");
  }

  async function saveUnit(event: FormEvent) {
    event.preventDefault();
    setBusy("save-unit");
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "save-unit", ...unitDraft, required_tech_ids: unitDraft.required_tech_ids.slice(0, 10), x: 0 })
    });
    const payload = await response.json().catch(() => ({}));
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Unit saved" : "Unit save failed", detail: response.ok ? "Unit class saved." : payload.error ?? "Could not save unit class." });
    if (response.ok) {
      setShowUnitForm(false);
      setUnitDraft(emptyUnitDraft(selectedTree, selectedEra, defaultUnitSections[0]));
      await load();
    }
    setBusy("");
  }

  async function deleteUnit(unit: UnitClass) {
    if (!window.confirm(`Delete ${unit.name}?`)) return;
    setBusy(`delete-unit:${unit.id}`);
    await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "delete-unit", unitId: unit.id })
    });
    await load();
    setBusy("");
  }

  async function unlockUnit(unit: UnitClass) {
    if (!canResearchSelectedTree || unit.tree_id !== data.assigned_tree_id) {
      const detail = "Players can only unlock units from their assigned ideology.";
      notify({ tone: "error", title: "Unlock blocked", detail });
      setMessage(detail);
      return;
    }
    setBusy(`unlock-unit:${unit.id}`);
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "unlock-unit", unitId: unit.id })
    });
    const payload = await response.json().catch(() => ({}));
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Unit unlocked" : "Unlock failed", detail: response.ok ? `${unit.name} unlocked.` : payload.error ?? "Could not unlock unit." });
    await load();
    setBusy("");
  }

  async function addEra() {
    setTextModal({ action: activeView === "units" ? "add-unit-era" : "add-era", title: "Add Era", value: `Era ${activeErasForTree.length + 1}` });
  }

  async function renameTree() {
    if (!selectedTreeInfo) return;
    setTextModal({ action: "rename-tree", title: "Rename Tech Tree", value: selectedTreeInfo.name });
  }

  async function renameEra(era: TechEra) {
    setTextModal({ action: activeView === "units" ? "rename-unit-era" : "rename-era", title: "Rename Era", value: era.name, eraId: era.id });
  }

  async function submitTextModal(event: FormEvent) {
    event.preventDefault();
    if (!textModal?.value.trim()) return;
    setBusy(textModal.action);
    const body = textModal.action === "add-era" || textModal.action === "add-unit-era"
      ? { action: textModal.action, treeId: selectedTree, name: textModal.value.trim() }
      : textModal.action === "rename-tree"
        ? { action: "rename-tree", treeId: selectedTree, name: textModal.value.trim() }
        : { action: textModal.action, eraId: textModal.eraId, name: textModal.value.trim() };
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
    const payload = await response.json().catch(() => ({}));
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Tech tree updated" : "Update failed", detail: response.ok ? "Change saved." : payload.error ?? "Could not save change." });
    if (response.ok && (textModal.action === "add-era" || textModal.action === "add-unit-era") && typeof payload.id === "string") {
      setSelectedEra(payload.id);
    }
    setTextModal(null);
    await load();
    setBusy("");
  }

  function exportBackup() {
    const backup = {
      trees: data.trees,
      eras: data.eras,
      unit_eras: data.unit_eras,
      sections,
      cards: data.cards,
      units: data.units,
      researched: data.researched
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `tech-tree-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importBackup(file: File) {
    const text = await file.text();
    const backup = JSON.parse(text);
    if (!window.confirm("Importing this backup will overwrite the current tech tree data. Continue?")) return;
    const response = await fetch("/api/tech", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "import-backup", backup })
    });
    const payload = await response.json().catch(() => ({}));
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Backup imported" : "Import failed", detail: response.ok ? "Tech tree data restored." : payload.error ?? "Could not import backup." });
    await load();
  }

  async function screenshotTree() {
    const node = treeRef.current;
    if (!node) return;
    try {
      const rect = node.getBoundingClientRect();
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable.");
      ctx.fillStyle = "#070a08";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      for (let x = 0; x < canvas.width; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
      }
      for (let y = 0; y < canvas.height; y += 28) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(viewport.x, viewport.y);
      ctx.scale(viewport.zoom, viewport.zoom);
      ctx.font = "700 13px Inter, Arial";
      ctx.fillStyle = selectedTreeInfo?.color ?? "#f59e0b";
      ctx.fillText(`${activeView === "units" ? "Units" : "Tech Tree"} / ${selectedTreeInfo?.name ?? "Tree"} / ${activeErasForTree.find((era) => era.id === selectedEra)?.name ?? ""}`, 8, 20);
      sections.forEach((section, rowIndex) => {
        const y = 44 + rowIndex * 144;
        ctx.strokeStyle = "rgba(245,158,11,0.35)";
        ctx.beginPath();
        ctx.moveTo(0, y - 14);
        ctx.lineTo(contentWidth, y - 14);
        ctx.stroke();
        ctx.fillStyle = "rgba(0,0,0,0.72)";
        ctx.fillRect(0, y, 180, 128);
        ctx.strokeStyle = "#46524b";
        ctx.strokeRect(0, y, 180, 128);
        ctx.fillStyle = selectedTreeInfo?.color ?? "#f59e0b";
        ctx.fillText(section, 16, y + 68);
        const rowItems = activeView === "units" ? unitsForPage.filter((unit) => unit.section === section) : cardsForPage.filter((card) => card.category === section);
        rowItems.forEach((item, index) => {
          const x = activeView === "tech" ? 196 + techCardX(item as TechCard, index) : 196 + index * 236;
          ctx.fillStyle = "#171b19";
          ctx.fillRect(x, y, 224, 112);
          ctx.strokeStyle = activeView === "units" && data.unlocked_units.includes(item.id) ? "#34d399" : activeView === "tech" && data.researched.includes(item.id) ? "#34d399" : "#3f3f46";
          ctx.strokeRect(x, y, 224, 112);
          ctx.fillStyle = "#f4f4f5";
          ctx.fillText(item.name.slice(0, 25), x + 12, y + 24);
          ctx.fillStyle = "#a1a1aa";
          if (activeView === "units") {
            const unit = item as UnitClass;
            ctx.fillText(`${unit.section} / ${unit.tier ?? "Tier ?"}`, x + 12, y + 44);
            ctx.fillStyle = "#d4d4d8";
            ctx.fillText(unit.description.slice(0, 30), x + 12, y + 64);
          } else {
            const card = item as TechCard;
            ctx.fillText(`${card.category} / ${card.tier ?? String(card.stats?.tier ?? "Tier ?")}`, x + 12, y + 44);
            ctx.fillStyle = "#fde68a";
            ctx.fillText(priceEntries(card).map(([key, value]) => `${formatResource(key)}: ${value}`).join(" / ") || "Free", x + 12, y + 64);
            const pen = cardPenetration(card);
            if (pen) {
              ctx.fillStyle = "#bae6fd";
              ctx.fillText(`Penetration: ${pen}`, x + 12, y + 84);
            }
          }
        });
      });
      ctx.restore();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not create screenshot PNG.");
      const url = URL.createObjectURL(blob);
      setScreenshotPreview((current) => {
        if (current?.url) URL.revokeObjectURL(current.url);
        return { url, blob, message: "Screenshot preview ready. Use Copy Screenshot, Download PNG, or right-click the preview image to save." };
      });
      try {
        if (!navigator.clipboard || !("ClipboardItem" in window)) throw new Error("Clipboard image copy is unavailable.");
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        notify({ tone: "success", title: "Screenshot copied", detail: "Screenshot copied to clipboard." });
        setScreenshotPreview((current) => current ? { ...current, message: "Screenshot copied to clipboard." } : current);
      } catch {
        setScreenshotPreview((current) => current ? { ...current, message: "Clipboard blocked by browser. Use Download PNG or right-click the preview image to save." } : current);
        notify({ tone: "info", title: "Screenshot preview ready", detail: "Clipboard blocked by browser. Use Download PNG or right-click the preview image to save." });
      }
    } catch (error) {
      notify({ tone: "error", title: "Screenshot failed", detail: "Screenshot failed." });
    }
  }

  async function copyScreenshotPreview() {
    if (!screenshotPreview) return;
    try {
      if (!navigator.clipboard || !("ClipboardItem" in window)) throw new Error("Clipboard image copy is unavailable.");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": screenshotPreview.blob })]);
      setScreenshotPreview({ ...screenshotPreview, message: "Screenshot copied to clipboard." });
      notify({ tone: "success", title: "Screenshot copied", detail: "Screenshot copied to clipboard." });
    } catch {
      setScreenshotPreview({ ...screenshotPreview, message: "Clipboard blocked by browser. Use Download PNG or right-click the preview image to save." });
      notify({ tone: "info", title: "Clipboard blocked", detail: "Clipboard blocked by browser. Use Download PNG or right-click the preview image to save." });
    }
  }

  function downloadScreenshotPreview() {
    if (!screenshotPreview) return;
    try {
      const link = document.createElement("a");
      link.href = screenshotPreview.url;
      link.download = "tech-tree-screenshot.png";
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setScreenshotPreview({ ...screenshotPreview, message: "Screenshot download started." });
      notify({ tone: "success", title: "Screenshot download", detail: "Screenshot download started." });
    } catch {
      setScreenshotPreview({ ...screenshotPreview, message: "Download blocked by preview environment. Right-click the preview image and save it manually." });
      notify({ tone: "info", title: "Download blocked", detail: "Download blocked by preview environment. Right-click the preview image and save it manually." });
    }
  }

  function startPan(event: MouseEvent) {
    if (techMoveMode) return;
    setDragging({ x: event.clientX, y: event.clientY, start: viewport });
  }

  function pan(event: MouseEvent) {
    if (techMoveMode) return;
    if (!dragging) return;
    setClampedViewport({
      ...dragging.start,
      x: dragging.start.x + event.clientX - dragging.x,
      y: dragging.start.y + event.clientY - dragging.y
    });
  }

  function startTechDrag(card: TechCard, index: number, event: MouseEvent<HTMLElement>) {
    if (!isAdmin || !techMoveMode || activeView !== "tech") return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(null);
    setDraggingTech({ id: card.id, startClientX: event.clientX, startX: techCardX(card, index) });
  }

  function moveTechDrag(event: MouseEvent) {
    if (!draggingTech) {
      pan(event);
      return;
    }
    event.preventDefault();
    const delta = (event.clientX - draggingTech.startClientX) / Math.max(0.1, viewport.zoom);
    const nextX = Math.max(0, draggingTech.startX + delta);
    setPendingTechPositions((current) => ({ ...current, [draggingTech.id]: nextX }));
  }

  function endTechDrag() {
    setDragging(null);
    setDraggingTech(null);
  }

  function openAddTech() {
    const nextDraft = emptyDraft(selectedTree, selectedEra || erasForTree[0]?.id || "", sections[0]);
    setDraft({ ...nextDraft, x: nextTechXForDraft(nextDraft) });
    setShowTechForm(true);
  }

  function openAddUnit() {
    const eraId = selectedEra || unitErasForTree[0]?.id || "";
    setUnitDraft(emptyUnitDraft(selectedTree, eraId, defaultUnitSections[0]));
    setShowUnitForm(true);
  }

  return (
    <CommandShell>
      <div className="mx-auto max-w-[1500px]">
        <SectionHeader eyebrow="research bureau" title="Tech Trees">
          <div className="flex flex-wrap gap-2">
            <div className="inline-flex overflow-hidden rounded border border-zinc-700 bg-zinc-950">
              <button
                type="button"
                onClick={() => setActiveView("tech")}
                className={`px-3 py-2 text-xs font-black uppercase tracking-wide transition ${activeView === "tech" ? "bg-emerald-500 text-black" : "text-zinc-200 hover:bg-zinc-900"}`}
              >
                Tech Tree
              </button>
              <button
                type="button"
                onClick={() => setActiveView("units")}
                className={`border-l border-zinc-700 px-3 py-2 text-xs font-black uppercase tracking-wide transition ${activeView === "units" ? "bg-emerald-500 text-black" : "text-zinc-200 hover:bg-zinc-900"}`}
              >
                Units
              </button>
            </div>
            <TacticalButton type="button" variant="ghost" onClick={screenshotTree}><Camera size={16} /> Screenshot Tech Tree</TacticalButton>
            {isAdmin ? (
              <>
                {activeView === "units" ? <TacticalButton type="button" onClick={openAddUnit}><Plus size={16} /> Add Unit</TacticalButton> : <TacticalButton type="button" onClick={openAddTech}><Plus size={16} /> Add Tech</TacticalButton>}
                <TacticalButton type="button" variant="amber" onClick={addEra} busy={busy === "add-era"}><Plus size={16} /> Add Era</TacticalButton>
              </>
            ) : null}
          </div>
        </SectionHeader>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {data.trees.map((tree) => (
            <button
              key={tree.id}
              onClick={() => setTree(tree.id)}
              className={`rounded border px-4 py-2 text-sm font-black uppercase tracking-wide ${selectedTree === tree.id ? "text-black" : "bg-zinc-950 text-zinc-200 hover:bg-zinc-900"}`}
              style={{ backgroundColor: selectedTree === tree.id ? tree.color : undefined, borderColor: tree.color }}
            >
              {tree.name}
            </button>
          ))}
          {selectedTreeInfo ? <span className="ml-auto rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300">Viewing: {selectedTreeInfo.ideology} {canResearchSelectedTree ? "/ research enabled" : profile?.role === "player" ? "/ preview only" : "/ admin"}</span> : null}
          {isOtherTreePreview ? <p className="w-full rounded border border-amber-500/50 bg-amber-950/50 px-3 py-2 text-sm font-black text-amber-200">Preview of other Tech tree</p> : null}
        </div>

        <CommandPanel className="mt-4 p-3">
          <div className="flex flex-wrap items-center gap-2">
            {activeErasForTree.map((era) => (
              <button key={era.id} onClick={() => setSelectedEra(era.id)} className={`rounded border px-4 py-2 text-sm font-bold ${selectedEra === era.id ? "border-amber-400 bg-amber-500 text-black" : "border-zinc-700 bg-zinc-950 text-zinc-200"}`}>
                {era.name}
              </button>
            ))}
            {isAdmin && selectedTreeInfo ? (
              <>
                <button type="button" onClick={renameTree} className="rounded border border-zinc-700 bg-black px-3 py-2 text-xs font-bold text-zinc-300">Rename Tree</button>
                {activeErasForTree.find((era) => era.id === selectedEra) ? <button type="button" onClick={() => renameEra(activeErasForTree.find((era) => era.id === selectedEra)!)} className="rounded border border-zinc-700 bg-black px-3 py-2 text-xs font-bold text-zinc-300">Rename Era</button> : null}
                <button type="button" onClick={exportBackup} className="ml-auto inline-flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200"><Download size={14} /> Export Tech Tree Backup</button>
                <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200"><Upload size={14} /> Import Tech Tree Backup</button>
                <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={(event) => event.target.files?.[0] && void importBackup(event.target.files[0])} />
              </>
            ) : null}
          </div>
        </CommandPanel>

        {message ? <p className="mt-4 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm">{message}</p> : null}

        <div className="mt-5">
          <CommandPanel className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-700 px-4 py-3">
              <div>
                <h2 className="font-black text-zinc-100">{activeView === "units" ? "Units" : "Tech Tree"} / {selectedTreeInfo?.name ?? "Tree"} / {activeErasForTree.find((era) => era.id === selectedEra)?.name ?? "No era"}</h2>
                <p className="text-xs text-zinc-400">{techMoveMode ? "Tech Move Mode active. Drag tech cards left/right. Press M again to save and exit." : "Mouse wheel zooms. Drag the page to pan. Section rows expand left to right."}</p>
                {activeView === "units" ? <p className="mt-2 inline-flex rounded border border-emerald-500/50 bg-emerald-950/40 px-2 py-1 text-xs font-black uppercase tracking-wide text-emerald-300">Units panel</p> : null}
              </div>
              <div className="flex items-center gap-2">
                {isAdmin && activeView === "tech" ? (
                  <button
                    type="button"
                    onClick={toggleTechMoveMode}
                    className={`rounded border px-3 py-2 text-xs font-black uppercase tracking-wide ${techMoveMode ? "border-amber-300 bg-amber-500 text-black" : "border-zinc-700 bg-black text-zinc-200"}`}
                  >
                    {techMoveMode ? "Move Mode On" : "Move Mode M"}
                  </button>
                ) : null}
                <span className="rounded border border-zinc-700 bg-black px-2 py-1 text-xs text-zinc-300">{Math.round(viewport.zoom * 100)}%</span>
                <TacticalButton type="button" variant="ghost" onClick={() => setClampedViewport(defaultViewport)}><RotateCcw size={15} /> Reset Zoom</TacticalButton>
              </div>
            </div>
            <div
              ref={treeRef}
              onMouseDown={startPan}
              onMouseMove={moveTechDrag}
              onMouseUp={endTechDrag}
              onMouseLeave={endTechDrag}
              className={`h-[1180px] overflow-hidden bg-[#080b09] bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[length:28px_28px] ${techMoveMode ? "cursor-default" : "cursor-grab active:cursor-grabbing"}`}
            >
            <div style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`, transformOrigin: "0 0", width: contentWidth, minHeight: contentHeight }} className="space-y-4 p-4">
              <div className="flex items-center gap-3">
                <span className="h-px flex-1" style={{ backgroundColor: selectedTreeInfo?.color ?? "#f59e0b" }} />
                <span className="rounded border border-zinc-700 bg-black/80 px-4 py-2 text-xs font-black uppercase tracking-[0.22em]" style={{ color: selectedTreeInfo?.color ?? "#f59e0b" }}>
                  {activeErasForTree.find((era) => era.id === selectedEra)?.name ?? "Era"}
                </span>
                <span className="h-px flex-1" style={{ backgroundColor: selectedTreeInfo?.color ?? "#f59e0b" }} />
              </div>
              {sections.map((section) => {
                const cards = cardsForPage.filter((card) => card.category === section);
                const units = unitsForPage.filter((unit) => unit.section === section);
                return (
                  <div key={section} className="grid grid-cols-[180px_1fr] gap-3">
                    <div className="flex min-h-32 items-center rounded border border-zinc-700 bg-black/70 px-4 text-sm font-black uppercase tracking-[0.18em]" style={{ color: selectedTreeInfo?.color ?? "#f59e0b" }}>
                      {section}
                    </div>
                    <div className={activeView === "units" ? "flex min-h-32 gap-3 rounded border border-zinc-800 bg-zinc-950/45 p-3" : "relative min-h-32 rounded border border-zinc-800 bg-zinc-950/45 p-3"}>
                      {activeView === "units" ? units.map((unit) => {
                        const unlocked = data.unlocked_units.includes(unit.id);
                        const missingRequired = unit.required_tech_ids.find((id) => !data.researched.includes(id));
                        const canUnlock = canResearchSelectedTree && !unlocked && !missingRequired;
                        return (
                          <article key={`unit-card-${section}-${unit.id}`} className={`relative h-44 w-64 shrink-0 rounded border bg-[#171b19] p-3 text-sm shadow-lg ${unlocked ? "border-emerald-400" : "border-zinc-700"}`}>
                            <button type="button" onClick={() => setSelectedUnit(unit)} className="absolute right-2 top-2 rounded border border-zinc-600 bg-black p-1 text-emerald-300"><Info size={13} /></button>
                            <h3 className="pr-7 font-black text-zinc-100">{unit.name}</h3>
                            <p className="mt-1 text-xs text-zinc-400">{unit.section} / {unit.tier ?? "Tier ?"}</p>
                            <p className="mt-1 text-xs text-amber-200">Origin: {unit.origin_country ?? "Unknown"}</p>
                            <p className="mt-2 max-h-20 overflow-hidden text-xs leading-5 text-zinc-200">{unit.description}</p>
                            {unlocked ? <p className="mt-2 text-xs font-bold text-emerald-300">Unlocked</p> : canUnlock ? (
                              <button type="button" onClick={() => unlockUnit(unit)} disabled={busy === `unlock-unit:${unit.id}`} className="mt-2 rounded bg-emerald-500 px-2 py-1 text-xs font-black text-black disabled:opacity-50">Unlock Free</button>
                            ) : canResearchSelectedTree && missingRequired ? (
                              <p className="mt-2 text-xs font-bold text-red-300">Required techs must be researched first.</p>
                            ) : profile?.role === "player" ? <p className="mt-2 text-xs text-zinc-500">Preview only</p> : null}
                            {isAdmin ? (
                              <div className="absolute bottom-2 right-2 flex gap-1">
                                <button type="button" onClick={() => { setUnitDraft({ id: unit.id, tree_id: unit.tree_id, era: unit.era, section: unit.section, name: unit.name, origin_country: unit.origin_country ?? "", description: unit.description, extra_info: unit.extra_info ?? "", tier: unit.tier ?? "Tier 1", required_tech_ids: unit.required_tech_ids ?? [] }); setShowUnitForm(true); }} className="rounded border border-zinc-600 px-1.5 py-0.5 text-[10px] text-zinc-300">Edit</button>
                                <button type="button" onClick={() => deleteUnit(unit)} className="rounded border border-red-500 px-1.5 py-0.5 text-red-300"><Trash2 size={10} /></button>
                              </div>
                            ) : null}
                          </article>
                        );
                      }) : cards.map((card, cardIndex) => {
                        const researched = data.researched.includes(card.id);
                        const missingLowerTier = missingLowerTierTech(card);
                        const canResearch = canResearchSelectedTree && !researched && !missingLowerTier;
                        const pen = cardPenetration(card);
                        const doctrineSummary = doctrineModifierSummary(card);
                        const cardX = techCardX(card, cardIndex);
                        return (
                          <article
                            key={`tech-card-${section}-${card.id}`}
                            onMouseDown={(event) => startTechDrag(card, cardIndex, event)}
                            className={`absolute top-3 h-28 w-56 shrink-0 rounded border bg-[#171b19] p-3 text-sm shadow-lg ${techMoveMode ? "cursor-ew-resize select-none ring-1 ring-amber-400/45" : ""} ${researched ? "border-emerald-400" : "border-zinc-700"}`}
                            style={{ left: cardX }}
                          >
                            <button type="button" onClick={() => setSelectedCard(card)} className="absolute right-2 top-2 rounded border border-zinc-600 bg-black p-1 text-emerald-300"><Info size={13} /></button>
                            <h3 className="pr-7 font-black text-zinc-100">{card.name}</h3>
                            <p className="mt-1 text-xs text-zinc-400">{card.category} / {card.tier ?? String(card.stats?.tier ?? "Tier ?")}</p>
                            <p className="mt-1 text-xs text-amber-200">{priceEntries(card).map(([key, value]) => `${formatResource(key)}: ${value}`).join(" / ") || "Free"}</p>
                            {pen ? <p className="mt-1 text-xs text-sky-200">Penetration: {pen}</p> : null}
                            {doctrineSummary.length ? <p className="mt-1 truncate text-xs text-sky-200" title={doctrineSummary.join(" / ")}>{doctrineSummary.join(" / ")}</p> : null}
                            {researched ? <p className="mt-2 text-xs font-bold text-emerald-300">Researched</p> : canResearch ? (
                              <button type="button" onClick={() => research(card)} disabled={busy === `research:${card.id}`} className="mt-2 rounded bg-emerald-500 px-2 py-1 text-xs font-black text-black disabled:opacity-50">Research</button>
                            ) : canResearchSelectedTree && missingLowerTier ? (
                              <p className="mt-2 text-xs font-bold text-red-300">Research previous tier techs first.</p>
                            ) : profile?.role === "player" ? <p className="mt-2 text-xs text-zinc-500">Preview only</p> : null}
                            {isAdmin ? (
                              <div className="absolute bottom-2 right-2 flex gap-1">
                            <button type="button" onClick={() => { setDraft({ id: card.id, tree_id: card.tree_id, era: card.era, category: card.category, name: card.name, origin_country: card.origin_country ?? "", description: card.description ?? card.special_features ?? "", tier: card.tier ?? String(card.stats?.tier ?? "Tier 1"), penetration: card.penetration ?? String(card.stats?.penetration ?? ""), costs: Object.fromEntries(priceEntries(card)), doctrine_modifiers: doctrineModifiersFromCard(card), general_template: ((card.stats as Record<string, unknown> | undefined)?.general_template as GeneralTemplate | null | undefined) ?? null, x: Number.isFinite(Number(card.x)) ? Number(card.x) : undefined }); setShowTechForm(true); }} className="rounded border border-zinc-600 px-1.5 py-0.5 text-[10px] text-zinc-300">Edit</button>
                                <button type="button" onClick={() => deleteTech(card)} className="rounded border border-red-500 px-1.5 py-0.5 text-red-300"><Trash2 size={10} /></button>
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                      {activeView === "units" && !units.length ? <p className="self-center text-sm text-zinc-500">No units in this row yet.</p> : null}
                      {activeView === "tech" && !cards.length ? <p className="self-center text-sm text-zinc-500">No techs in this row yet.</p> : null}
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
          </CommandPanel>
        </div>

        {showTechForm && isAdmin ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
            <CommandPanel className="max-h-[92vh] w-full max-w-3xl overflow-auto p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-black">{draft.id ? "Edit Tech" : "Add Tech"}</h2>
                <button type="button" onClick={() => setShowTechForm(false)} className="rounded border border-zinc-700 bg-black px-3 py-1 text-sm">Close</button>
              </div>
              <form onSubmit={saveTech} className="mt-4 grid gap-3">
                <label className="text-sm font-bold text-zinc-300">Tech Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required /></label>
                <label className="text-sm font-bold text-zinc-300">Origin Country<input value={draft.origin_country} onChange={(event) => setDraft({ ...draft, origin_country: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required /></label>
                <label className="text-sm font-bold text-zinc-300">Tech description text field
                  <textarea ref={descriptionRef} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} className="mt-1 h-36 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100" required />
                </label>
                <button type="button" onClick={highlightGold} className="w-fit rounded border border-amber-400/70 bg-amber-950 px-3 py-2 text-sm font-bold text-amber-200">Highlight selected text gold</button>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-sm font-bold text-zinc-300">Tech tier<input value={draft.tier} onChange={(event) => setDraft({ ...draft, tier: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required /></label>
                  <label className="text-sm font-bold text-zinc-300">Cannon Penetration<input value={draft.penetration} onChange={(event) => setDraft({ ...draft, penetration: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Optional, e.g. 75mm" /></label>
                  <label className="text-sm font-bold text-zinc-300">Ideology tech tree selection
                    <select value={draft.tree_id} onChange={(event) => {
                      const treeId = event.target.value;
                      const eraId = data.eras.find((era) => era.tree_id === treeId)?.id ?? "";
                      patchDraft({ tree_id: treeId, era: eraId });
                    }} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {data.trees.map((tree) => <option key={tree.id} value={tree.id}>{tree.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-bold text-zinc-300">Era/page selection
                    <select value={draft.era} onChange={(event) => patchDraft({ era: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {data.eras.filter((era) => era.tree_id === draft.tree_id).map((era) => <option key={era.id} value={era.id}>{era.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-bold text-zinc-300">Section/class selection
                    <select value={draft.category} onChange={(event) => patchDraft({ category: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {sections.map((section) => <option key={section}>{section}</option>)}
                    </select>
                  </label>
                </div>
                <div className="mt-2 rounded border border-zinc-700 bg-black/30 p-4">
                  <p className="text-sm font-black uppercase tracking-[0.18em] text-amber-300">Price</p>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {resourceKeys.map((resource) => (
                      <label key={resource} className="grid grid-cols-[1fr_110px] items-center gap-3 text-sm text-zinc-300">
                        {formatResource(resource)}
                        <input type="number" min={0} value={draft.costs[resource] ?? 0} onChange={(event) => updateCost(resource, Number(event.target.value) || 0)} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-100" />
                      </label>
                    ))}
                  </div>
                </div>
                {draft.category === "Doctrines" ? (
                  <div className="mt-2 rounded border border-sky-700/70 bg-sky-950/20 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-black uppercase tracking-[0.18em] text-sky-300">Doctrine modifiers</p>
                        <p className="mt-1 text-xs text-zinc-400">Modifiers are stored separately and applied only to factions that research this doctrine.</p>
                      </div>
                      <button type="button" onClick={() => addDoctrineModifier()} className="rounded border border-sky-500/70 bg-sky-950 px-3 py-2 text-xs font-bold text-sky-100"><Plus size={14} className="inline" /> Add modifier</button>
                    </div>
                    <div className="mt-3 grid gap-3">
                      {!draft.doctrine_modifiers.length ? <p className="text-xs text-zinc-500">No doctrine modifiers added.</p> : null}
                      {draft.doctrine_modifiers.map((modifier, index) => (
                        <div key={modifier.id ?? index} className="grid gap-2 rounded border border-zinc-700 bg-black/35 p-3 lg:grid-cols-[1.1fr_1fr_110px_1fr_auto]">
                          <select value={modifier.type} onChange={(event) => updateDoctrineModifier(index, { type: event.target.value as DoctrineModifierType })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                            {doctrineModifierTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                          </select>
                          <select value={modifier.target} onChange={(event) => updateDoctrineModifier(index, { target: event.target.value as DoctrineTarget })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                            {doctrineTargets.map((target) => <option key={target.value} value={target.value}>{target.label}</option>)}
                          </select>
                          <input type="number" step="0.1" value={modifier.value} onChange={(event) => updateDoctrineModifier(index, { value: Number(event.target.value) || 0 })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" />
                          {modifier.target === "specific_model" ? (
                            <select value={modifier.modelName ?? ""} onChange={(event) => updateDoctrineModifier(index, { modelName: event.target.value || null })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                              <option value="">Select model/type</option>
                              {data.approved_vehicle_models.map((model) => <option key={model} value={model}>{model}</option>)}
                            </select>
                          ) : modifier.type === "production_price" ? (
                            <select value={modifier.resource ?? "bp"} onChange={(event) => updateDoctrineModifier(index, { resource: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                              {resourceKeys.map((resource) => <option key={resource} value={resource}>{formatResource(resource)}</option>)}
                            </select>
                          ) : (
                            <p className="self-center text-xs text-zinc-500">Base value + modifier. Negative values reduce stats.</p>
                          )}
                          <button type="button" onClick={() => removeDoctrineModifier(index)} className="rounded border border-red-500/70 bg-red-950 px-2 py-2 text-xs font-black text-red-100">X</button>
                          {modifier.type === "production_price" ? <p className="lg:col-span-5 text-xs text-amber-200">Production price doctrines do not apply to Sub-1BP vehicles.</p> : null}
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 rounded border border-emerald-600/50 bg-emerald-950/10 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-black uppercase tracking-[0.18em] text-emerald-300">Add General</p>
                          <p className="mt-1 text-xs text-zinc-400">Researching this doctrine unlocks this general type for hire.</p>
                        </div>
                        {!draft.general_template ? (
                          <button
                            type="button"
                            onClick={() => setDraft((current) => ({ ...current, general_template: { id: crypto.randomUUID(), name: "", description: "", cost_currency: 0, max_divisions: 32, bonuses: [] } }))}
                            className="rounded border border-emerald-500/70 bg-emerald-950 px-3 py-2 text-xs font-bold text-emerald-100"
                          >
                            <Plus size={14} className="inline" /> Add General
                          </button>
                        ) : (
                          <button type="button" onClick={() => setDraft((current) => ({ ...current, general_template: null }))} className="rounded border border-red-500/70 bg-red-950 px-3 py-2 text-xs font-bold text-red-100">Remove General</button>
                        )}
                      </div>
                      {draft.general_template ? (
                        <div className="mt-3 grid gap-2">
                          <div className="grid gap-2 md:grid-cols-[1fr_130px]">
                            <input value={draft.general_template.name} onChange={(event) => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, name: event.target.value } : null }))} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="General type name" />
                            <input type="number" min={0} value={draft.general_template.cost_currency} onChange={(event) => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, cost_currency: Number(event.target.value) || 0 } : null }))} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="Currency cost" />
                          </div>
                          <textarea value={draft.general_template.description} onChange={(event) => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, description: event.target.value } : null }))} rows={2} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="General description" />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, bonuses: [...current.general_template.bonuses, { id: crypto.randomUUID(), type: "speed_kph", target: "ground_all", value: 1 }] } : null }))}
                              className="rounded border border-sky-500/70 bg-sky-950 px-3 py-2 text-xs font-bold text-sky-100"
                            >
                              <Plus size={14} className="inline" /> Add General Bonus
                            </button>
                          </div>
                          {draft.general_template.bonuses.map((bonus, bonusIndex) => (
                            <div key={bonus.id ?? bonusIndex} className="grid gap-2 rounded border border-zinc-700 bg-black/35 p-2 lg:grid-cols-[1fr_1fr_110px_auto]">
                              <select value={bonus.type} onChange={(event) => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, bonuses: current.general_template.bonuses.map((item, index) => index === bonusIndex ? { ...item, type: event.target.value as DoctrineModifierType } : item) } : null }))} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                                {doctrineModifierTypes.filter((type) => type.value !== "production_price").map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                              </select>
                              <select value={bonus.target} onChange={(event) => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, bonuses: current.general_template.bonuses.map((item, index) => index === bonusIndex ? { ...item, target: event.target.value as DoctrineTarget } : item) } : null }))} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                                {doctrineTargets.map((target) => <option key={target.value} value={target.value}>{target.label}</option>)}
                              </select>
                              <input type="number" step="0.1" value={bonus.value} onChange={(event) => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, bonuses: current.general_template.bonuses.map((item, index) => index === bonusIndex ? { ...item, value: Number(event.target.value) || 0 } : item) } : null }))} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" />
                              <button type="button" onClick={() => setDraft((current) => ({ ...current, general_template: current.general_template ? { ...current.general_template, bonuses: current.general_template.bonuses.filter((_, index) => index !== bonusIndex) } : null }))} className="rounded border border-red-500/70 bg-red-950 px-2 py-2 text-xs font-black text-red-100">X</button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <TacticalButton type="submit" busy={busy === "save-tech"}><Save size={16} /> Save Tech</TacticalButton>
              </form>
            </CommandPanel>
          </div>
        ) : null}

        {showUnitForm && isAdmin ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
            <CommandPanel className="max-h-[92vh] w-full max-w-3xl overflow-auto p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-black">{unitDraft.id ? "Edit Unit" : "Add Unit"}</h2>
                <button type="button" onClick={() => setShowUnitForm(false)} className="rounded border border-zinc-700 bg-black px-3 py-1 text-sm">Close</button>
              </div>
              <form onSubmit={saveUnit} className="mt-4 grid gap-3">
                <label className="text-sm font-bold text-zinc-300">Unit/Class Name<input value={unitDraft.name} onChange={(event) => setUnitDraft({ ...unitDraft, name: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required /></label>
                <label className="text-sm font-bold text-zinc-300">Origin Country<input value={unitDraft.origin_country} onChange={(event) => setUnitDraft({ ...unitDraft, origin_country: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required /></label>
                <label className="text-sm font-bold text-zinc-300">Full Description<textarea value={unitDraft.description} onChange={(event) => setUnitDraft({ ...unitDraft, description: event.target.value })} className="mt-1 h-32 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100" required /></label>
                <label className="text-sm font-bold text-zinc-300">Extra Info<textarea value={unitDraft.extra_info} onChange={(event) => setUnitDraft({ ...unitDraft, extra_info: event.target.value })} className="mt-1 h-24 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100" /></label>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-sm font-bold text-zinc-300">Tier<input value={unitDraft.tier} onChange={(event) => setUnitDraft({ ...unitDraft, tier: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required /></label>
                  <label className="text-sm font-bold text-zinc-300">Section/class selection
                    <select value={unitDraft.section} onChange={(event) => setUnitDraft({ ...unitDraft, section: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {defaultUnitSections.map((section) => <option key={section}>{section}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-bold text-zinc-300">Ideology tech tree selection
                    <select value={unitDraft.tree_id} onChange={(event) => {
                      const treeId = event.target.value;
                      const eraId = data.unit_eras.find((era) => era.tree_id === treeId)?.id ?? "";
                      setUnitDraft({ ...unitDraft, tree_id: treeId, era: eraId });
                    }} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {data.trees.map((tree) => <option key={tree.id} value={tree.id}>{tree.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-bold text-zinc-300">Era/page selection
                    <select value={unitDraft.era} onChange={(event) => setUnitDraft({ ...unitDraft, era: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {data.unit_eras.filter((era) => era.tree_id === unitDraft.tree_id).map((era) => <option key={era.id} value={era.id}>{era.name}</option>)}
                    </select>
                  </label>
                </div>
                <div className="rounded border border-zinc-700 bg-black/30 p-3">
                  <p className="text-sm font-black uppercase tracking-[0.18em] text-amber-300">Optional Required Techs</p>
                  <p className="mt-1 text-xs text-zinc-400">Select up to 10 techs from this ideology. Units unlock for free once all selected techs are researched.</p>
                  <div className="mt-3 rounded border border-zinc-800 bg-zinc-950 p-2">
                    <div className="flex min-h-10 flex-wrap gap-2 rounded border border-zinc-800 bg-black/40 p-2">
                      {selectedRequiredTechs.length ? selectedRequiredTechs.map((card) => (
                        <span key={`selected-required-tech-${card.id}`} className="inline-flex items-center gap-2 rounded border border-emerald-500/45 bg-emerald-950/50 px-2 py-1 text-xs font-bold text-emerald-100">
                          {card.name}
                          <button
                            type="button"
                            onClick={() => setUnitDraft({ ...unitDraft, required_tech_ids: unitDraft.required_tech_ids.filter((id) => id !== card.id) })}
                            className="rounded border border-emerald-400/40 px-1 text-[10px] text-emerald-200 hover:bg-emerald-900"
                          >
                            Remove
                          </button>
                        </span>
                      )) : <span className="self-center text-xs text-zinc-500">No required techs selected.</span>}
                    </div>
                    <details className="group mt-2">
                      <summary className="cursor-pointer list-none rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-bold text-zinc-200 hover:border-amber-400">
                        Select required techs ({unitDraft.required_tech_ids.length}/10)
                      </summary>
                      <div className="mt-2 max-h-60 overflow-auto rounded border border-zinc-800 bg-black p-2">
                        {requiredTechOptions.length ? requiredTechOptions.map((card) => {
                          const selected = unitDraft.required_tech_ids.includes(card.id);
                          const atLimit = unitDraft.required_tech_ids.length >= 10 && !selected;
                          return (
                            <button
                              key={`required-tech-option-${card.id}`}
                              type="button"
                              disabled={atLimit}
                              onClick={() => {
                                const next = selected
                                  ? unitDraft.required_tech_ids.filter((id) => id !== card.id)
                                  : [...unitDraft.required_tech_ids, card.id].slice(0, 10);
                                setUnitDraft({ ...unitDraft, required_tech_ids: Array.from(new Set(next)) });
                              }}
                              className={`mb-1 grid w-full grid-cols-[1fr_auto] gap-3 rounded border px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-45 ${selected ? "border-emerald-500 bg-emerald-950/55 text-emerald-100" : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-amber-400"}`}
                            >
                              <span className="font-bold">{card.name}</span>
                              <span className="text-zinc-400">{card.tier ?? String(card.stats?.tier ?? "Tier ?")} / {card.category}</span>
                            </button>
                          );
                        }) : <p className="rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-500">No techs available.</p>}
                      </div>
                    </details>
                  </div>
                </div>
                <TacticalButton type="submit" busy={busy === "save-unit"}><Save size={16} /> Save Unit</TacticalButton>
              </form>
            </CommandPanel>
          </div>
        ) : null}

        {textModal && isAdmin ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
            <CommandPanel className="w-full max-w-md p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-black">{textModal.title}</h2>
                <button type="button" onClick={() => setTextModal(null)} className="rounded border border-zinc-700 bg-black px-3 py-1 text-sm">Close</button>
              </div>
              <form onSubmit={submitTextModal} className="mt-4">
                <label className="block text-sm font-bold text-zinc-300">
                  Name
                  <input
                    value={textModal.value}
                    onChange={(event) => setTextModal({ ...textModal, value: event.target.value })}
                    className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
                    required
                  />
                </label>
                <TacticalButton type="submit" className="mt-4 w-full" busy={busy === textModal.action}>
                  <Save size={16} /> Save
                </TacticalButton>
              </form>
            </CommandPanel>
          </div>
        ) : null}

        {screenshotPreview ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4">
            <CommandPanel className="flex max-h-[92vh] w-full max-w-5xl flex-col p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">screenshot export</p>
                  <h2 className="mt-1 text-xl font-black">Tech Tree Screenshot</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setScreenshotPreview((current) => {
                    if (current?.url) URL.revokeObjectURL(current.url);
                    return null;
                  })}
                  className="rounded border border-zinc-700 bg-black px-3 py-1 text-sm"
                >
                  Close
                </button>
              </div>
              <p className="mt-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200">{screenshotPreview.message}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <TacticalButton type="button" onClick={copyScreenshotPreview}><Camera size={16} /> Copy Screenshot</TacticalButton>
                <TacticalButton type="button" variant="amber" onClick={downloadScreenshotPreview}><Download size={16} /> Download PNG</TacticalButton>
              </div>
              <div className="mt-4 min-h-0 overflow-auto rounded border border-zinc-700 bg-black p-3">
                <img src={screenshotPreview.url} alt="Tech tree screenshot preview" className="mx-auto max-h-[62vh] max-w-full rounded border border-zinc-800 bg-[#070a08]" />
              </div>
              <p className="mt-3 text-xs text-zinc-400">If clipboard and download are blocked by the preview environment, right-click the preview image and save it manually.</p>
            </CommandPanel>
          </div>
        ) : null}

        {selectedCard ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
            <CommandPanel className="w-full max-w-2xl p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">{selectedCard.category}</p>
                  <h2 className="mt-1 text-2xl font-black">{selectedCard.name}</h2>
                </div>
                <button type="button" onClick={() => setSelectedCard(null)} className="rounded border border-zinc-700 bg-black px-3 py-1 text-sm">Close</button>
              </div>
              <div className="mt-4 grid gap-2 text-sm text-zinc-300 md:grid-cols-2">
                <p><b className="text-zinc-100">Origin:</b> {selectedCard.origin_country ?? "Unknown"}</p>
                <p><b className="text-zinc-100">Tier:</b> {selectedCard.tier ?? String(selectedCard.stats?.tier ?? "Unassigned")}</p>
                <p><b className="text-zinc-100">Class/section:</b> {selectedCard.category}</p>
                <p><b className="text-zinc-100">Price:</b> {priceEntries(selectedCard).map(([key, value]) => `${formatResource(key)}: ${value}`).join(" / ") || "Free"}</p>
                {cardPenetration(selectedCard) ? <p><b className="text-zinc-100">Penetration:</b> {cardPenetration(selectedCard)}</p> : null}
              </div>
              {doctrineModifierSummary(selectedCard).length ? (
                <div className="mt-4 rounded border border-sky-700/60 bg-sky-950/20 p-4 text-sm text-sky-100">
                  <p className="font-black uppercase tracking-[0.18em] text-sky-300">Doctrine Effects</p>
                  <ul className="mt-2 grid gap-1">
                    {doctrineModifierSummary(selectedCard).map((line) => <li key={line}>{line}</li>)}
                  </ul>
                </div>
              ) : null}
              <div className="mt-4 rounded border border-zinc-700 bg-zinc-950 p-4 text-sm leading-6 text-zinc-200" dangerouslySetInnerHTML={{ __html: renderDescription(selectedCard.description ?? selectedCard.special_features) }} />
            </CommandPanel>
          </div>
        ) : null}

        {selectedUnit ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
            <CommandPanel className="w-full max-w-2xl p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">{selectedUnit.section}</p>
                  <h2 className="mt-1 text-2xl font-black">{selectedUnit.name}</h2>
                </div>
                <button type="button" onClick={() => setSelectedUnit(null)} className="rounded border border-zinc-700 bg-black px-3 py-1 text-sm">Close</button>
              </div>
              <div className="mt-4 grid gap-2 text-sm text-zinc-300 md:grid-cols-2">
                <p><b className="text-zinc-100">Origin:</b> {selectedUnit.origin_country ?? "Unknown"}</p>
                <p><b className="text-zinc-100">Tier:</b> {selectedUnit.tier ?? "Unassigned"}</p>
                <p><b className="text-zinc-100">Class/section:</b> {selectedUnit.section}</p>
                <p><b className="text-zinc-100">Unlock:</b> {data.unlocked_units.includes(selectedUnit.id) ? "Unlocked" : "Available if requirements are met"}</p>
              </div>
              <div className="mt-4 rounded border border-zinc-700 bg-zinc-950 p-4 text-sm leading-6 text-zinc-200">
                <p className="font-black text-zinc-100">Description</p>
                <p className="mt-2 whitespace-pre-wrap">{selectedUnit.description}</p>
              </div>
              <div className="mt-3 rounded border border-zinc-700 bg-zinc-950 p-4 text-sm leading-6 text-zinc-200">
                <p className="font-black text-zinc-100">Extra Info</p>
                <p className="mt-2 whitespace-pre-wrap">{selectedUnit.extra_info || "None"}</p>
              </div>
              {selectedUnit.required_tech_ids.length ? (
                <p className="mt-3 text-xs text-zinc-400">Required techs: {selectedUnit.required_tech_ids.map((id) => data.cards.find((card) => card.id === id)?.name ?? id).join(", ")}</p>
              ) : <p className="mt-3 text-xs text-emerald-300">No required techs. Free unlock.</p>}
            </CommandPanel>
          </div>
        ) : null}
      </div>
    </CommandShell>
  );
}
