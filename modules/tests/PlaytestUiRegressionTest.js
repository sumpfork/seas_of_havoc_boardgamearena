const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

// `deps` supplies stubs for the dojo modules a handler actually uses, keyed by the tail of the
// dependency path ("dojo/_base/fx" -> "fx"). Anything not supplied stays undefined, as before.
function loadModule(name, deps = {}, globals = {}) {
  let module;
  // Every module takes constants.js for its (debug-only) console: supply the real one.
  if (name !== "constants.js" && !deps["constants.js"]) {
    deps = { ...deps, "constants.js": loadModule("constants.js") };
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js", name), "utf8"), {
    define: (dependencies, factory) => {
      module = factory(...dependencies.map(dep => deps[dep.split("/").pop()]));
    },
    console: { log() {}, groupCollapsed() {}, groupEnd() {}, warn() {}, error() {} },
    globalThis: { console: { log() {}, groupCollapsed() {}, groupEnd() {}, warn() {}, error() {} } },
    _: text => text,
    getLibUrl: name => name,
    g_gamethemeurl: "",
    ...globals,
  });
  return module;
}

const notifications = loadModule("notifications.js");
// Improvisation's copied card offers the same ship selector as a normal play. Preview and
// submission must both follow it, even when the player changes their mind after selecting a card.
{
  let shipChoice = { value: "1" };
  let selectorHtml;
  let onShipChange;
  let previewShip;
  let sent;
  const document = { body: {}, addEventListener() {}, querySelector: () => shipChoice };
  const query = () => Object.assign([], { connect: (event, context, callback) => { onShipChange = callback; } });
  const copyDialogs = loadModule("dialogs.js", {
    "dom-construct": { place: (html, target) => { if (target === "card_ship_choice") selectorHtml = html; } },
    lang: { hitch: (context, callback) => callback.bind(context) },
    on() {}, query,
    "bga-cards": { LineStock: class { addCard() {} } },
  }, { document });
  const preview = loadModule("cardPreview.js", {}, { document });
  const copyGame = {
    player_id: "1",
    gamedatas: { playerinfo: { 1: { player_ship: "Brig", player_ship2: "Galleon" } } },
    cleanupCardPlayDialog() {},
    _makeCardDependencyTree: () => [], _renderCardChoiceRows: () => [],
    _updateCardPlayControls() { this.updateCardPreview(); },
    _decisionSummary: () => ["fire left"],
    clearCardPreview() {}, showActionPreview: (actions, decisions, ship) => { previewShip = ship; },
    updateCardPreview: preview.updateCardPreview,
    bgaPerformAction: (name, args) => { sent = { name, args }; },
  };
  const card = { card_type: 19, actions: [{ action: "fire", range: 3 }] };
  copyDialogs.showCardPlayDialog.call(copyGame, card, 55, 55);
  assert.match(selectorHtml, /name="card_ship" value="2"/, "A copied card offers both ships");
  for (const ship of ["2", "1"]) {
    shipChoice.value = ship;
    onShipChange();
    assert.equal(previewShip, ship === "2" ? "1_2" : "1");
    copyDialogs._sendPlayCard.call(copyGame, card, 55, ["fire left"], false, 55);
    assert.equal(sent.name, "actResolveCaptainCard");
    assert.equal(sent.args.ship, Number(ship), "The server receives the ship shown in the preview");
    assert.deepEqual(JSON.parse(sent.args.choices), { card_id: 55 });
  }
  shipChoice = null;
  copyDialogs._sendPlayCard.call(copyGame, card, 55, ["fire left"], false, 55);
  assert.equal(sent.args.ship, undefined, "Single-ship games need no ship choice");
}
// Boarding Party sends each owner their new hold; render it without waiting for a pickup animation.
for (const tokens of [[{ id: 55, type_arg: 1 }], [], [{ id: 56, type_arg: 2 }]]) {
  let renderedBooty;
  const bootyGame = {
    player_id: "1",
    updateMyBootyToken() { renderedBooty = this.booty_tokens; },
  };
  notifications.notif_bootyTokenUsed.call(bootyGame, { player_id: 1, booty_tokens: tokens });
  assert.equal(renderedBooty, tokens, "A booty transfer immediately redraws the owner's current hold");
}
let lastSeaPhaseBanner = null;
const bannerUtils = loadModule("utils.js");
const bannerGame = {
  bga: { gameArea: {
    addLastTurnBanner: message => { lastSeaPhaseBanner = message; },
    removeLastTurnBanner: () => { lastSeaPhaseBanner = null; },
  } },
  updateLastSeaPhaseBanner: bannerUtils.updateLastSeaPhaseBanner,
  showScoreSheet() {},
};
bannerGame.updateLastSeaPhaseBanner(false);
assert.equal(lastSeaPhaseBanner, null);
notifications.notif_lastSeaPhase.call(bannerGame);
assert.equal(lastSeaPhaseBanner, "Last Sea Phase: the game ends after this phase.", "the public notification shows the BGA banner");
bannerGame.updateLastSeaPhaseBanner(true);
assert.equal(lastSeaPhaseBanner, "Last Sea Phase: the game ends after this phase.", "setup restores a triggered banner");
notifications.notif_endScores.call(bannerGame, { endScores: {} });
assert.equal(lastSeaPhaseBanner, null, "the banner disappears for final scoring");
const occupied = { shipyard: { n1: { occupying_player_id: "1", corsair_occupying_player_id: "2" } } };
const cleared = { shipyard: { n1: { occupying_player_id: null, corsair_occupying_player_id: null } } };
let renderedSlots;
const game = {
  market: { getCards: () => [] },
  islandSlots: occupied,
  players: {},
  gamedatas: { islandslots: occupied },
  positionMarketSkiffSlots() {},
  assertNoStrayMarketCards() {},
  updateIslandSlots(slots) { renderedSlots = slots; },
};
notifications.notif_marketUpdated.call(game, { market: [], islandslots: cleared });
assert.equal(renderedSlots, cleared, "Refill must render cleared server slots, including Corsair overlays");
assert.equal(game.gamedatas.islandslots, cleared);
notifications.notif_marketUpdated.call(game, { market: [] });
assert.equal(renderedSlots, cleared, "Timely Trading must preserve slots when no slot update is sent");

// A reshuffle takes cards out of the pile, after a restock has put its own there.
const scrapPileCards = [{ id: 1 }, { id: 2 }];
let scrapCount, scrapTop = "unset";
game.scrapPile = {
  getCards: () => scrapPileCards,
  addCard(card) { scrapPileCards.push(card); },
  // Like bga-cards: the manager deletes the element wherever it is, then tells its stock.
  cardRemoved(card, settings) {
    assert.equal(settings.autoUpdateCardNumber, false, "no fake card on top of the pile");
    scrapPileCards.splice(scrapPileCards.findIndex((c) => c.id === card.id), 1);
  },
  setCardNumber(count, top) { scrapCount = count; scrapTop = top; },
};
// Stock.removeCard would orphan a card still animating into the pile; only the manager removes it.
game.cardsManager = { removeCard: (card, settings) => game.scrapPile.cardRemoved(card, settings) };
game.removeFromPile = bannerUtils.removeFromPile;
notifications.notif_marketUpdated.call(game, { market: [], scrapped: [{ id: 3 }], reshuffled: [{ id: 1 }, { id: 3 }] });
assert.deepEqual(scrapPileCards.map((c) => c.id), [2], "reshuffled cards leave the scrap pile");
assert.equal(scrapCount, 1, "the pile recounts");
assert.equal(scrapTop, null);
scrapCount = "untouched";
notifications.notif_marketUpdated.call(game, { market: [], reshuffled: [] });
assert.equal(scrapCount, "untouched", "no reshuffle leaves the pile alone");

const discarded = [];
let removed = 0;
const discardGame = {
  player_id: '1',
  playerDiscard: { addCard: card => discarded.push(card) },
  _removeCardFromSelectionOrPile() { removed++; },
  cleanupCardPick() {},
};
notifications.notif_cardsDiscarded.call(discardGame, { player_id: '2', cards: [{ id: 47, type: 12 }] });
assert.equal(discarded.length, 0, "Another player's discard must not enter My Discard");
assert.equal(removed, 0);
notifications.notif_cardsDiscarded.call(discardGame, { player_id: 1, cards: [{ id: 29, type: 74 }] });
assert.equal(discarded[0].id, 29);
assert.equal(removed, 1, "Own discard must move out of hand");

// Ships and flags are looked up by id to be made choices on the board.
const handlers = loadModule("stateHandlers.js", {}, { document: { getElementById: (id) => ({ id, classList: { add() {} } }) } });
const utils = loadModule("utils.js");
const buttons = [];
let action;
let title;
handlers.onUpdateActionButtons.call({
  resourceIcon: utils.resourceIcon,
  addResourceButtons: utils.addResourceButtons,
  addBoardingPartyChoices: handlers.addBoardingPartyChoices,
  isCurrentPlayerActive: () => true,
  gamedatas: { players: { 2389208: { name: "pgorniak4" } } },
  statusBar: {
    addActionButton: (label, callback, options) => buttons.push({ label, callback, options }),
    setTitle: (text, args) => { title = { text, args }; },
  },
  bgaPerformAction: (name, args) => { action = { name, args }; },
}, "boardingParty", { targets: [{ player_id: "2389208", resources: { sail: 1, cannonball: 0 }, booty_token_count: 1 }] });
// One target: the title names it and the resources are the usual icon-only choice buttons, blue
// (the default): BGA's guidelines keep grey for unavailable actions.
assert.equal(title.args.player, "pgorniak4");
assert.equal(buttons[0].label, utils.resourceIcon("sail"), "Only resources the target holds are offered");
assert.equal(buttons[0].options?.color, undefined);
assert.equal(buttons[1].label, "Booty token");
buttons[0].callback();
assert.equal(action.name, "actBoardingPartySteal");
assert.equal(action.args.target_player_id, "2389208", "Actions must still send the target ID");
// Resource labels must stay readable to assistive technology and preserve action payloads.
for (const resource of ["sail", "cannonball", "doubloon", "infamy"]) {
  assert.match(utils.resourceIcon(resource), new RegExp('aria-label="' + resource + '"'));
}
assert.throws(() => utils.resourceIcon("unknown"), /Unknown resource icon/);
const chosen = [];
const iconGame = {
  player_id: "1",
  resourceIcon: utils.resourceIcon,
  addResourceButtons: utils.addResourceButtons,
  showBarStep: utils.showBarStep,
  addFireShotButtons: loadModule("dialogs.js").addFireShotButtons,
  addCountChoice: handlers.addCountChoice,
  addMerchantSubstituteChoices: handlers.addMerchantSubstituteChoices,
  addBoardingPartyChoices: handlers.addBoardingPartyChoices,
  makeChoosable: (element, label, onPick) => chosen.push({ element, label, onPick }),
  gamedatas: { players: { 2389208: { name: "pgorniak4" } } },
  isCurrentPlayerActive: () => true,
  statusBar: {
    addActionButton: (label, callback, options) => buttons.push({ label, callback, options }),
    removeActionButtons: () => { buttons.length = 0; },
    setTitle() {},
  },
  bgaPerformAction: (name, args) => { action = { name, args }; },
  canPlayerAfford: () => true,
  payWithOptionalBooty: (cost, name, args) => { action = { name, args }; },
  restoreServerGameState() {},
  setClientState() {},
  playable_cards: { 1: { cost: { sail: 2, cannonball: 1, doubloon: 3 } } },
  _pendingMerchantPurchase: { combinations: [{ cb: 2, sail: 1 }] },
  onMerchantSubstituteChosen: (cb, sail) => { action = { cb, sail }; },
  onMerchantSubstituteCancel() {},
};
buttons.length = 0;
handlers.onUpdateActionButtons.call(iconGame, "huntTheBounty", { targets: [
  { ship: "2", ship_name: "Xebec", player_name: "Opponent" },
  { ship: "2_2", ship_name: "War Junk", player_name: "Opponent" },
] });
// The targets are the ships on the board; the action bar keeps only the skip.
assert.deepEqual(chosen.map((c) => [c.element.id, c.label]),
  [["player_ship_2", "Xebec (Opponent)"], ["player_ship_2_2", "War Junk (Opponent)"]]);
assert.deepEqual(buttons.map(b => b.label), ["Skip (No Target)"]);
for (const [index, ship] of ["2", "2_2"].entries()) {
  chosen[index].onPick();
  assert.equal(action.name, "actHuntTheBountyChooseTarget");
  assert.equal(action.args.target_ship, ship);
}
buttons.length = 0;
handlers.onUpdateActionButtons.call(iconGame, "client_merchantSubstitute", {});
assert.equal(buttons[0].label, '2 ' + utils.resourceIcon('doubloon') + ' → 2 ' + utils.resourceIcon('cannonball') + ', 1 ' + utils.resourceIcon('doubloon') + ' → 1 ' + utils.resourceIcon('sail'));
buttons[0].callback();
assert.deepEqual(action, { cb: 2, sail: 1 });
buttons.length = 0;
// Six trades would overflow the action bar (four buttons at most): the direction comes first.
for (const direction of [0, 1]) {
  handlers.onUpdateActionButtons.call(iconGame, "barter", { resources: { sail: 1, cannonball: 1, doubloon: 1 }, infamy: 3 });
  assert.equal(buttons.length, 3, "two directions and the skip");
  buttons[direction].callback();
  assert.equal(buttons.length, 4, "three trades and a way back");
  for (const button of buttons.slice(0, 3)) {
    assert.equal((button.label.match(/role="img"/g) || []).length, 2);
    button.callback();
    assert.equal(action.name, "actBarterExchange");
  }
  assert.equal(action.args.direction, direction === 0 ? "resource_to_infamy" : "infamy_to_resource");
  buttons.length = 0;
}
// Every "pick a resource" prompt uses the same grey icon buttons, in sail / cannonball / doubloon order.
buttons.length = 0;
handlers.onUpdateActionButtons.call(iconGame, "chainShotLoss", { options: ["doubloon", "sail"] });
assert.deepEqual(buttons.map((b) => b.label), [utils.resourceIcon("sail"), utils.resourceIcon("doubloon")]);
buttons[1].callback();
assert.equal(action.name, "actChainShotLose");
assert.equal(action.args.resource, "doubloon");

// Status bar movement and firing choices preview on the board like the card play dialog.
const previewed = [];
const fireAction = { action: "fire", range: 2, cost: { cannonball: 1 } };
handlers.onUpdateActionButtons.call({
  ...iconGame,
  canPlayerAfford: (cost) => cost === fireAction.cost,
  _choiceLabelHtml: (shot) => shot.name,
  addPreviewedActionButton: (label, callback, preview) => previewed.push({ label, preview }),
}, "postCollisionFire", { action: fireAction, ship: "7_2" });
assert.deepEqual(previewed.map((b) => b.label), ["fire left", "fire right"]);
assert.equal(previewed[1].preview.actions[0], fireAction);
assert.equal(previewed[1].preview.decisions[0], "fire right");
assert.equal(previewed[1].preview.ship, "7_2", "the preview is drawn for the ship that fires");
// Retaliation's free shot offers the ship's shot upgrades too, e.g. Bow and Stern Chasers.
previewed.length = 0;
buttons.length = 0;
const retaliationShot = { action: "fire", range: 3, variants: [
  { name: "fire", range: 3, cost: [], count: 1, shot: "cannon", sides: ["left", "right"], both_sides: false },
  { name: "chaser", range: 3, cost: [], count: 1, shot: "cannon", sides: ["fore", "aft"], both_sides: false },
] };
loadModule("dialogs.js").setupCaptainCardSelection.call({
  ...iconGame,
  cleanupCaptainCardSelection() {},
  canPlayerAfford: () => true,
  _choiceLabelHtml: (shot) => shot.name,
  addPreviewedActionButton: (label, callback, preview) => previewed.push({ label, preview }),
  statusBar: { ...iconGame.statusBar, setTitle() {} },
}, { ability: "retaliation", ship: "7", shot: retaliationShot, _private: { available_cards: [] } });
assert.deepEqual(buttons.map((b) => b.label), ["fire", "chaser", "Scrap without firing"], "weapon first: four shots overflow the bar");
buttons[1].callback();
assert.deepEqual(previewed.map((b) => b.label), ["chaser fore", "chaser aft"]);
buttons.length = 0;

buttons.length = 0;
// Timely Trading: the two resources one at a time; purchases are buttons on the market cards.
let marketButtonsAdded = false;
iconGame.addTimelyTradingPurchaseButtons = () => { marketButtonsAdded = true; };
handlers.onUpdateActionButtons.call(iconGame, "timelyTrading", { market: [{ id: 42, type: 1 }] });
assert.equal(buttons.length, 3);
assert.ok(marketButtonsAdded);
buttons[0].callback();
assert.equal(buttons.length, 4, "three second resources and a way back");
assert.match(buttons[0].label, /^Gain <span[^>]*soh_sail.*soh_sail/);
assert.match(buttons[1].label, /^Gain <span[^>]*soh_sail.*soh_cannonball/);
buttons[1].callback();
assert.deepEqual({ ...action.args }, { first: "sail", second: "cannonball" });
buttons.length = 0;
// Each market card gets a purchase button; the Merchant's doubloons cover only what they're short of.
const placed = [];
const purchases = loadModule("purchases.js", {
  query: () => [],
  "dom-construct": {
    destroy() {},
    place(html, slot) {
      const node = {
        slot, classList: { add(c) { node.disabledClass = c; } }, textContent: "",
        addEventListener(_, cb) { node.onclick = cb; },
      };
      placed.push(node);
      return node;
    },
  },
});
const timelyGame = (bootyRes, held = { sail: 1, cannonball: 1, doubloon: 5 }) => ({
  ...iconGame,
  player_captain: "merchant",
  canPlayerAfford: utils.canPlayerAfford,
  merchantCost: utils.merchantCost,
  merchantSubstitutions: utils.merchantSubstitutions,
  purchaseButtonHtml: () => "",
  getPlayerResources: () => held,
  getMyBootyTokenRes: () => bootyRes,
  getMyBootyTokenId: () => 7,
  assertNoStrayMarketCards() {},
  bootyOverlapsCost: utils.bootyOverlapsCost,
  resolveBootyResources: (res) => res,
  computeEffectiveCost: utils.computeEffectiveCost,
  _sendWithOptionalBooty: loadModule("dialogs.js")._sendWithOptionalBooty,
  playable_cards: {
    1: { cost: { sail: 2, cannonball: 1, doubloon: 3 } },
    2: { cost: { doubloon: 99 } },
    3: { cost: { sail: 2, doubloon: 5 } },
    4: { cost: { cannonball: 2 } },
  },
  market: {
    getCards: () => [{ id: 42, type: 1 }, { id: 43, type: 2 }, { id: 44, type: 3 }],
    slots: { market_slot_n1: "s1", market_slot_n3: "s3", market_slot_n4: "s4" },
  },
  marketSlotMap: { 42: "market_slot_n1", 43: "market_slot_n3", 44: "market_slot_n4" },
});
purchases.addTimelyTradingPurchaseButtons.call(timelyGame(null));
assert.deepEqual(placed.map((b) => b.slot), ["s1", "s3", "s4"]);
placed[0].onclick();
assert.equal(action.name, "actTimelyTradingPurchaseCard");
assert.deepEqual({ ...action.args }, { card_id: 42, doubloons_as_cannonballs: 0, doubloons_as_sails: 1 });
assert.equal(placed[1].disabledClass, "disabled");
assert.equal(placed[1].onclick, undefined, "an unaffordable card can't be bought");
assert.equal(placed[2].disabledClass, "disabled", "6 doubloons short of 5 without booty");
// A booty sail makes card 3 affordable, and the only way to pay for it is with the token.
placed.length = 0;
purchases.addTimelyTradingPurchaseButtons.call(timelyGame({ sail: 1 }));
assert.equal(placed[2].disabledClass, undefined);
placed[2].onclick();
assert.deepEqual({ ...action.args }, { card_id: 44, doubloons_as_cannonballs: 0, doubloons_as_sails: 0, use_booty_card_id: 7 });
// The Merchant's booty doubloons are wild: 2 of them pay a 2-cannonball card with nothing in hand.
placed.length = 0;
const brokeMerchant = timelyGame({ doubloon: 2 }, {});
brokeMerchant.market = { getCards: () => [{ id: 45, type: 4 }], slots: { market_slot_n1: "s1" } };
brokeMerchant.marketSlotMap = { 45: "market_slot_n1" };
purchases.addTimelyTradingPurchaseButtons.call(brokeMerchant);
assert.equal(placed[0].disabledClass, undefined, "booty doubloons stand in for cannonballs");
placed[0].onclick();
assert.deepEqual({ ...action.args }, { card_id: 45, doubloons_as_cannonballs: 2, doubloons_as_sails: 0, use_booty_card_id: 7 });
// One booty token can be split across market purchases: what one card leaves goes to the next.
{
  const g = { ...utils, getPlayerResources: () => ({}) };
  assert.deepEqual({ ...g.bootyLeftover({ sail: 2, choice: 1 }, { sail: 1 }) }, { sail: 1, choice: 1 });
  assert.deepEqual({ ...g.bootyLeftover({ sail: 1, choice: 2 }, { sail: 1, cannonball: 1 }) }, { choice: 1 });
  assert.deepEqual({ ...g.bootyLeftover({ doubloon: 2 }, { doubloon: 3 }) }, {});
}
// Extortion uses every flag you control, in an order you choose: the flags on the player board.
let chosenFlag = null;
iconGame.onExtortionFlagChosen = flag => { chosenFlag = flag; };
chosen.length = 0;
handlers.onUpdateActionButtons.call(iconGame, "extortion", { pending_flags: ["green", "red", "tan", "blue"] });
assert.deepEqual(chosen.map((c) => c.element.id), ["green_flag_p1", "red_flag_p1", "tan_flag_p1", "blue_flag_p1"]);
assert.equal(buttons.length, 1, "only the skip is in the action bar");
chosen[2].onPick();
assert.equal(chosenFlag, "tan", "the player picks which flag resolves next");
buttons[0].callback();
assert.equal(action.name, "actSkipExtortion");
buttons.length = 0;
{
  const atMostFour = (what) => assert.ok(buttons.length <= 4, what + ": " + buttons.length + " buttons");
  // Merchant: a 3-cannonball, 2-sail card with doubloons to spare - twelve mixes.
  const combinations = [];
  for (let cb = 0; cb <= 3; cb++) for (let sail = 0; sail <= 2; sail++) combinations.push({ cb, sail });
  handlers.onUpdateActionButtons.call({ ...iconGame, _pendingMerchantPurchase: { combinations } }, "client_merchantSubstitute", {});
  atMostFour("merchant cannonballs");
  assert.equal(buttons[0].options.disabled, true, "the stepper starts at the fewest");
  buttons[2].callback(); // +
  buttons[1].callback(); // choose 1 doubloon for a cannonball
  atMostFour("merchant sails");
  buttons[2].callback(); // 2 for sails
  assert.deepEqual(action, { cb: 1, sail: 2 });
  buttons.length = 0;
  // Boarding Party: all three resources and a booty token.
  handlers.onUpdateActionButtons.call(iconGame, "boardingParty", { targets: [
    { player_id: "2389208", resources: { sail: 1, cannonball: 1, doubloon: 1 }, booty_token_count: 1 },
  ] });
  atMostFour("boarding party");
  buttons[0].callback();
  atMostFour("boarding party resources");
  buttons[2].callback();
  assert.deepEqual({ ...action.args }, { target_player_id: "2389208", item: "doubloon" });
  buttons.length = 0;
  // Firing with two upgraded weapons as well as the cannon: six shots.
  const variants = ["fire", "carronade", "chain shot"].map((name) => ({ name, sides: ["left", "right"], range: 2 }));
  const shotLabels = [];
  handlers.onUpdateActionButtons.call({
    ...iconGame,
    _choiceLabelHtml: (option) => option.name,
    addPreviewedActionButton: (label) => { shotLabels.push(label); buttons.push({ label }); },
  }, "postCollisionFire", { action: { action: "fire", variants }, ship: "1" });
  atMostFour("weapons");
  buttons[1].callback();
  atMostFour("sides");
  assert.deepEqual(shotLabels, ["carronade left", "carronade right"]);
  buttons.length = 0;
}
handlers.onUpdateActionButtons.call(iconGame, "client_extortionGreenResource", {});
assert.equal(buttons.length, 4, "three resources and a way back");
buttons[1].callback();
assert.equal(action.name, "actExtortionUseFlag");
assert.deepEqual({ ...action.args }, { flag: "green", resource: "cannonball" });
const dialogs = loadModule("dialogs.js");
let scrapAction;
dialogs.confirmScrapCard.call({
  checkAction(name, silent) {
    if (name !== "actScrapCard") {
      assert.equal(silent, true, "Probing other scrap actions must not show an error during ordinary scrap");
      return false;
    }
    return true;
  },
  bgaPerformAction(name) { scrapAction = name; },
}, 30);
assert.equal(scrapAction, "actScrapCard");
const privateScraps = { available_cards: [{ id: 42, type: 19 }] };
let shownScraps;
for (const flag of ["green", "tan", "blue", "red"]) {
  buttons.length = 0;
  handlers.onUpdateActionButtons.call(
    { ...iconGame, setupScrapCardSelection: cards => { shownScraps = cards; } },
    "cardFlag", { flag, _private: privateScraps },
  );
  assert.equal(buttons.length, flag === "green" ? 4 : flag === "red" ? 1 : 2);
  if (flag === "green") {
    assert.match(buttons[0].label, /aria-label="sail"/);
    buttons[0].callback();
    assert.equal(action.name, "actResolveCardFlag");
    assert.equal(action.args.resource, "sail");
  } else if (flag !== "red") {
    buttons[0].callback();
    assert.equal(action.name, "actResolveCardFlag");
  }
  buttons.at(-1).callback();
  assert.equal(action.name, "actSkipCardFlag");
}
dialogs.confirmScrapCard.call({
  checkAction: name => name === "actResolveCardFlag",
  bgaPerformAction(name, args) { action = { name, args }; },
}, 42);
assert.equal(action.name, "actResolveCardFlag");
assert.equal(action.args.card_id, 42);
assert.equal(shownScraps, privateScraps.available_cards, "Red flag must use only the active player's private scrap choices");
// The Corsair's occupied-slot highlight only lasts while the Corsair is the one placing a skiff.
{
  const classList = () => {
    const names = new Set();
    return { contains: name => names.has(name), toggle: (name, on) => { on ? names.add(name) : names.delete(name); } };
  };
  const skiff = { classList: classList() };
  const slotElement = { classList: classList(), querySelectorAll: () => [skiff] };
  const islandSlots = loadModule("islandSlots.js", {}, { $: id => (id === "skiff_slot_shipyard_n1" ? slotElement : null) });
  const corsairGame = {
    ...islandSlots,
    player_captain: "corsair",
    corsairOccupiedPlacementAvailable: true,
    corsairOccupiedSlotNames: ["shipyard"],
    islandSlots: { shipyard: { n1: { occupying_player_id: "2", corsair_occupying_player_id: null } } },
    active: true,
    isCurrentPlayerActive() { return this.active; },
    gamedatas: { gamestate: { possibleactions: ["actPlaceSkiff"], args: {} } },
    updateHandSelectionMode() {},
    highlightActivePlayerShips() {},
    updateCardPurchaseButtons() {},
    _savePurchaseSnapshot() {},
  };
  const highlighted = () => slotElement.classList.contains("soh_corsair_selectable");
  handlers.onEnteringState.call(corsairGame, "islandTurn", { args: {} });
  assert.equal(highlighted(), true, "The Corsair's own island turn highlights eligible occupied slots");
  assert.equal(skiff.classList.contains("soh_corsair_selectable_hint"), true);
  assert.equal(slotElement.classList.contains("soh_occupied_blocked"), false);

  corsairGame.active = false;
  handlers.onEnteringState.call(corsairGame, "islandTurn", { args: {} });
  assert.equal(highlighted(), false, "Another player's island turn clears the Corsair highlight");

  corsairGame.active = true;
  handlers.onEnteringState.call(corsairGame, "islandTurn", { args: {} });
  corsairGame.gamedatas.gamestate = { possibleactions: ["actCompletePurchases"], args: {} };
  for (const state of ["cardPurchases", "cardPurchasesCompleted"]) {
    handlers.onEnteringState.call(corsairGame, state, { args: {} });
    assert.equal(highlighted(), false, `${state} must not leave the Corsair highlight from the island phase`);
    assert.equal(skiff.classList.contains("soh_corsair_selectable_hint"), false);
  }
}
let gameMethods;
const scoreNodes = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../seasofhavoc.js"), "utf8"), {
  define: (dependencies, factory) => factory(...dependencies.map(name =>
    name === "dojo/_base/declare" ? (name, base, methods) => {
      gameMethods = methods;
      return { prototype: {} };
    } : {})),
  getLibUrl: name => name,
  g_gamethemeurl: "",
  ebg: { core: { gamegui: {} } },
  $: id => scoreNodes[id],
  _: text => text,
  console,
});
gameMethods.setupGameArea.call({ bga: { gameArea: { getElement: () => ({ insertAdjacentHTML() {} }) } } });

// A skull is both a child of its old space and the moving marker: animate it only once.
for (const [from, to, corners] of [[0, 44, [15, 30]], [44, 0, [30, 15]], [59, 61, [0]], [0, 60, [15, 30, 45]]]) {
  for (let s = 0; s < 60; s++) {
    const spot = gameMethods.getScoreSpot(s);
    scoreNodes[gameMethods.scoreLocationId(s)] = {
      children: [],
      getBoundingClientRect: () => ({ left: spot.x, top: spot.y, width: 0, height: 0 }),
      appendChild(marker) {
        marker.parentNode.children = marker.parentNode.children.filter(m => m !== marker);
        marker.parentNode = this;
        this.children.push(marker);
      },
    };
  }
  const animations = [];
  const marker = {
    dataset: { score: from }, style: {},
    parentNode: scoreNodes[gameMethods.scoreLocationId(from)],
    getBoundingClientRect() {
      const anchor = this.parentNode.getBoundingClientRect();
      return { left: anchor.left - 12, top: anchor.top - 12, width: 24, height: 24 };
    },
    animate(keyframes) { animations.push(keyframes); return { finished: Promise.resolve() }; },
  };
  scoreNodes.score_marker_1 = marker;
  marker.parentNode.children.push(marker);
  gameMethods.moveScoreMarker.call({
    scoreLocationId: gameMethods.scoreLocationId,
    fanScoreMarkers() {},
    bgaAnimationsActive: () => true,
  }, '1', to);
  assert.equal(animations.length, 1, `${from} → ${to} must start exactly one skull animation`);
  const destination = gameMethods.getScoreSpot(to % 60);
  const expected = [from % 60, ...corners, to % 60].map(s => {
    const spot = gameMethods.getScoreSpot(s);
    return `${spot.x - destination.x}px ${spot.y - destination.y}px`;
  });
  assert.deepEqual(Array.from(animations[0], frame => frame.translate), expected, "waypoints stay on the track");
  assert.equal(marker.parentNode, scoreNodes[gameMethods.scoreLocationId(to)]);
}
const logArgs = { resource_change: "gains 3 [skiff]", booty_usage: "1 [cannonball]" };
gameMethods.bgaFormatText.call({ skiffSvgHtml: utils.skiffSvgHtml, iconifyMarkers: utils.iconifyMarkers, resourceIcon: utils.resourceIcon }, "resources", logArgs);
assert.match(logArgs.resource_change, /<svg /);
assert.match(logArgs.resource_change, /aria-label="skiff"/);
assert.doesNotMatch(logArgs.resource_change, /\bid=/, "Repeated log icons must not duplicate DOM IDs");
assert.match(logArgs.booty_usage, /soh_log_resource soh_cannonball/);
assert.match(utils.skiffHtml("board-skiff", "ff0000"), /fill:#ff0000/);
console.log("Playtest UI regressions passed");

const treasureSeeker = loadModule("treasureSeeker.js");
let relocationCleaned = false;
treasureSeeker.setupTreasureSeekerAdjust.call({
  cleanupTreasureSeekerAdjust() { relocationCleaned = true; },
  isCurrentPlayerActive() { return false; },
}, { shipwreck_arg: '0', valid_positions: [{ x: 1, y: 1 }] });
assert.equal(relocationCleaned, true, "Inactive players clear old relocation controls without creating new ones");

// Card play dialog: rows must render in tree order, each followed by the rows its options unlock.
const dialogGame = {
  resourceIcon: utils.resourceIcon,
  _makeCardDependencyTree: dialogs._makeCardDependencyTree,
  _renderCardChoiceRows: dialogs._renderCardChoiceRows,
  _rows: dialogs._rows,
  _choiceLabelHtml: dialogs._choiceLabelHtml,
  _choiceGlyph: dialogs._choiceGlyph,
  _choiceName: dialogs._choiceName,
};
const renderRows = actions =>
  dialogGame._renderCardChoiceRows(dialogGame._makeCardDependencyTree.call(dialogGame, actions));

const twoFires = renderRows([
  { action: "fire", range: 3, cost: { cannonball: 1 } },
  { action: "fire", range: 2, cost: { cannonball: 1 } },
]);
assert.equal(twoFires.length, 2);
assert.ok(twoFires[0].includes("card_choice_0_option_0"), "sibling rows must keep tree order");
assert.ok(twoFires[1].includes("card_choice_1_option_0"));

// Nimble Hull wraps a sailing card in a choice and repeats its nested maneuver choices.
const forkManeuver = { action: "choice", choices: [
  { action: "left" },
  { action: "sequence", name: "forward", actions: [
    { action: "forward" },
    { action: "choice", cost: { sail: 1 }, choices: [{ action: "left" }, { action: "forward" }, { action: "right" }] },
  ] },
  { action: "right" },
] };
const nimbleActions = [{ action: "choice", choices: [
  { action: "sequence", name: "resolve once", actions: [forkManeuver] },
  { action: "sequence", name: "nimble hull maneuver twice", actions: [forkManeuver, forkManeuver] },
] }];
const nimbleRows = renderRows(nimbleActions);
assert.match(nimbleRows[0], /Nimble Hull: maneuver twice/, "The display label keeps its punctuation");
assert.match(nimbleRows[0], /value="nimble hull maneuver twice"/, "The submitted decision contains no colon");
const nimbleIds = [...nimbleRows.join("").matchAll(/id="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(nimbleIds).size, nimbleIds.length, "Nested Nimble Hull choices must have unique radio IDs");
assert.equal(nimbleRows.length, 7, "Both maneuvers retain all their choice rows");
{
  const inputs = {};
  inputs.card_choices_remaining = { textContent: "" };
  inputs.play_card_button = {};
  const controls = loadModule("dialogs.js", {
    dom: { byId: id => inputs[id] },
    "dom-class": { toggle: (node, name, enabled) => { (typeof node === "string" ? inputs[node] : node)[name] = enabled; } },
    "dom-style": { get: row => row.display, set: (row, key, value) => { row[key] = value; } },
    "dom-attr": {
      set: input => { input.disabled = true; }, remove: input => { input.disabled = false; },
    },
    query: () => [{ textContent: "" }],
  });
  const tree = dialogs._makeCardDependencyTree(nimbleActions);
  const makeInputs = tree => tree.forEach(options => {
    const row = { display: "" };
    options.forEach(option => {
      inputs[option.id] = { checked: false, disabled: false, dataset: {}, parentNode: { parentNode: row } };
      makeInputs(option.children);
    });
  });
  makeInputs(tree);
  let passes = 0;
  let ready;
  const controlGame = {
    ...controls, dep_tree: tree,
    addResources: (a, b) => ({ sail: (a.sail || 0) + (b.sail || 0) }),
    canPlayerAfford: cost => (cost.sail || 0) <= 0,
    updateCardPreview() {},
    _updatePlayCardButton() {
      controls._updatePlayCardButton.call(this);
      ready = !inputs.play_card_button.disabled;
    },
    _showHideCardPlayControls(branch, ...args) {
      if (branch === tree) assert.ok(++passes < 20, "Updating nested choices must settle without freezing");
      controls._showHideCardPlayControls.call(this, branch, ...args);
    },
  };
  const choose = (branch, name) => {
    const options = [...branch.values()][0];
    options.forEach(option => { inputs[option.id].checked = option.name === name; });
    passes = 0;
    controlGame._updateCardPlayControls();
    return options.find(option => option.name === name).children;
  };
  const twice = choose(tree, "nimble hull maneuver twice");
  choose(new Map([[...twice.entries()][1]]), "right");
  assert.deepEqual(Array.from(controlGame._decisionSummary(tree, true)), ["nimble hull maneuver twice", null, "right"],
    "For the preview, an unanswered row keeps the later decisions in their place");
  [...twice.entries()][1][1].forEach(option => { inputs[option.id].checked = false; });
  controlGame._updateCardPlayControls();
  assert.equal(ready, false, "The maneuver choices must be answered before playing");
  assert.equal(inputs.card_choices_remaining.textContent, "2 choices remaining");
  const highlightedRows = () => new Set(Object.values(inputs)
    .map(input => input.parentNode?.parentNode).filter(row => row?.soh_needs_choice)).size;
  assert.equal(highlightedRows(), 2, "Only the two visible unanswered rows are highlighted");
  const maneuvers = [...twice.entries()];
  choose(new Map([maneuvers[0]]), "forward"); // The unaffordable extension automatically skips.
  assert.equal(inputs.card_choices_remaining.textContent, "1 choice remaining");
  assert.equal(highlightedRows(), 1, "An automatic skip does not need another choice");
  choose(new Map([maneuvers[1]]), "right");
  assert.equal(ready, true, "Both chosen maneuvers enable Play Card");
  assert.equal(inputs.card_choices_remaining.textContent, "");
  assert.equal(highlightedRows(), 0);
  assert.deepEqual(Array.from(controlGame._decisionSummary(tree)), ["nimble hull maneuver twice", "forward", "skip", "right"]);
  const once = choose(tree, "resolve once");
  assert.equal(inputs.card_choices_remaining.textContent, "1 choice remaining", "Hidden branches no longer count");
  assert.equal(highlightedRows(), 1);
  choose(once, "left");
  assert.equal(ready, true, "Switching back to resolve once remains playable");
  assert.deepEqual(Array.from(controlGame._decisionSummary(tree)), ["resolve once", "left"], "Hidden maneuvers do not leak decisions");
  const fixedOnly = dialogs._makeCardDependencyTree([{ action: "forward" }]);
  makeInputs(fixedOnly);
  assert.equal(controlGame._updateCardChoiceHints(fixedOnly), 0, "Fixed moves never ask for a choice");
  assert.equal(controlGame._updateCardChoiceHints(new Map()), 0, "Cards without choice rows are ready");
  const pivots = Array.from(dialogs._makeCardDependencyTree([
    { action: "choice", choices: [{ action: "pivot left" }, { action: "pivot 180", option_cost: { sail: 1 } }] },
  ]).values());
  assert.equal(pivots.length, 1, "An option's own cost adds no row of its own");
  assert.equal(pivots[0][0].cost, undefined);
  assert.equal(pivots[0][1].cost.sail, 1);
}
{
  const preview = loadModule("cardPreview.js");
  const forward = [{ action: "forward" }, { action: "forward", cost: { sail: 1 } }];
  const actions = [{ action: "choice", choices: [
    { action: "sequence", name: "nimble hull maneuver twice", actions: [...forward, ...forward] },
  ] }];
  const marks = preview.simulateCardPlay(actions, ["nimble hull maneuver twice", "forward", "skip"],
    { x: 0, y: 0, heading: 2 }, () => null);
  const ghost = marks.find(mark => mark.type === "ghost");
  assert.equal(ghost.x, 3, "The preview also consumes the first paid move before the second maneuver's skip");
}
const sequenceRows = renderRows([
  { action: "sequence", actions: [{ action: "forward", cost: { sail: 1 } }] },
  { action: "fire", range: 3, cost: { cannonball: 1 } },
]);
assert.equal(sequenceRows.length, 2, "An action after a sequence must not replace the sequence's row");

// Market card 58: one choice, each branch unlocking its own side/skip row.
const choiceRows = renderRows([
  { action: "choice", choices: [
    { action: "fire", range: 3, cost: { cannonball: 1 } },
    { action: "2 x fire", range: 2, cost: { cannonball: 2 } },
  ] },
]);
assert.equal(choiceRows.length, 3);
assert.ok(choiceRows[0].includes('value="2 x fire"'), "the choice itself comes first");
assert.ok(choiceRows[1].includes('value="fire left"'), "then the rows its first option unlocks");
assert.ok(choiceRows[2].includes('value="2 x fire right"'));
assert.ok(choiceRows[2].includes("range 2") && choiceRows[2].includes('data-resource="cannonball"'),
  "chips must show range and cost");

// Every optional action keeps its own "skip" chip; passing the whole card is the dialog's button.
const skipRows = actions =>
  dialogGame._renderCardChoiceRows(dialogGame._makeCardDependencyTree.call(dialogGame, actions)).join("");
const optionalRows = skipRows([
  { action: "choice", choices: [
    { action: "fire", range: 3, cost: { cannonball: 1 } },
    { action: "2 x fire", range: 2, cost: { cannonball: 2 } },
  ] },
]);
assert.ok(optionalRows.includes('value="skip"'), "an all-optional card still offers skip on its row");
assert.ok(!optionalRows.includes('value="pass"'), "passing is the button's job, not a row option");

// Moves the card always makes get a locked row of their own; moves inside a choice do not.
const fixedTree = dialogGame._makeCardDependencyTree.call(dialogGame, [
  { action: "forward" },
  { action: "fire", range: 3, cost: { cannonball: 1 } },
  { action: "choice", choices: [{ action: "left" }, { action: "right" }] },
]);
const rowsOf = tree => [...tree.values()].map(options => options.map(o => o.name + (o.fixed ? " (fixed)" : "")));
assert.deepEqual(JSON.parse(JSON.stringify(rowsOf(fixedTree))), [
  ["forward (fixed)"],
  ["fire left", "fire right", "skip"],
  ["left", "right"],
], "the fixed forward is listed, with no skip; the choice's options add no rows of their own");

// Selection dialogs show previews under display ids: the real cards must stay in the hand, or the
// stock books a card it never receives the element for and the dialog renders empty.
const added = [];
const previews = dialogs._addPreviewCards.call({}, { addCard: c => added.push(c) }, {
  11: { id: "11", type: "77", location: "hand" },
  12: { id: "12", type: "11", location: "player_discard" },
}, card => card.location === "hand");
assert.equal(added.length, 1, "filtered cards are skipped");
assert.equal(added[0].id, 30011, "stocks get a display id, never the real one");
assert.equal(added[0].type, "77");
assert.equal(previews.get(30011).id, "11", "display id maps back to the real card");
assert.equal(previews.size, 1);

// Clicking a pile opens the bounded viewer, and must beat the top card's own zoom handler.
let opened = null;
let stopped = false;
const pileEl = { listeners: {}, setAttribute() {}, addEventListener(type, fn, capture) { this.listeners[type] = { fn, capture }; } };
dialogs.bindPileViewer.call({}, pileEl, "My Discard", () => { opened = { title: "My Discard", cards: [{ id: "7", type: "3" }] }; });
assert.equal(pileEl.listeners.click.capture, true, "capture phase, or the card zoom wins the click");
pileEl.listeners.click.fn({ stopPropagation: () => { stopped = true; }, preventDefault() {} });
assert.equal(stopped, true);
assert.deepEqual(opened.cards.map(c => c.id), ["7"]);
assert.equal(opened.title, "My Discard");

// Booty is offered only when it helps: spent outright when the cost is otherwise unaffordable,
// asked about when either way works, skipped when the token cannot cover any of the cost.
const bootyCalls = [];
const bootyGame = {
  getMyBootyTokenRes: () => ({ sail: 1 }),
  bootyOverlapsCost: (tokenRes, cost) => Object.keys(cost).some(r => tokenRes[r] > 0),
  canPlayerAfford: () => true,
  setClientState: (state, args) => bootyCalls.push({ state, args }),
  _sendWithOptionalBooty: dialogs._sendWithOptionalBooty,
  _resolveBootyChoice: dialogs._resolveBootyChoice,
  restoreServerGameState() {},
};
let sent = null;
bootyGame._sendWithOptionalBooty.call(bootyGame, { cannonball: 1 }, useBooty => { sent = useBooty; }, "q");
assert.equal(sent, false, "a token that covers none of the cost must not trigger the prompt");
assert.equal(bootyCalls.length, 0);

sent = null;
bootyGame._sendWithOptionalBooty.call(bootyGame, { sail: 1 }, useBooty => { sent = useBooty; }, "q");
assert.equal(sent, null, "affordable either way: ask first");
assert.equal(bootyCalls[0].state, "client_bootyPlayConfirm");
bootyGame._resolveBootyChoice.call(bootyGame, true);
assert.equal(sent, true, "answering yes sends with the booty token");

sent = null;
bootyGame.canPlayerAfford = () => false;
bootyGame._sendWithOptionalBooty.call(bootyGame, { sail: 1 }, useBooty => { sent = useBooty; }, "q");
assert.equal(sent, true, "unaffordable without booty: spend it without asking");

// Damage cards must reach the discard pile as cards; a typeless entry renders face down.
const damageAdded = [];
notifications.notif_damageReceived.call({
  player_id: "1",
  playerDiscard: { addCard: card => damageAdded.push(card) },
  scrapPile: { contains: () => false },
  updateDamageDeckCount() {},
}, { player_id: "1", damage_card: { id: "88", type: "0" }, damage_deck_size: 17 });
assert.equal(damageAdded.length, 1);
assert.equal(damageAdded[0].id, "88");
assert.equal(damageAdded[0].type, "0", "the card keeps its type, or the pile shows a card back");

// Damage taken from the scrap pile (damage deck empty) must not leave a fake face-down top card.
let scrapCards = [{ id: "5" }, { id: "88" }];
const scrapCalls = [];
notifications.notif_damageReceived.call({
  player_id: "1",
  playerDiscard: { addCard() {} },
  cardsManager: {
    removeCard(card, settings) { scrapCalls.push(["remove", settings]); scrapCards = scrapCards.filter(c => c.id != card.id); },
  },
  removeFromPile: bannerUtils.removeFromPile,
  scrapPile: {
    contains: card => scrapCards.some(c => c.id == card.id),
    getCards: () => scrapCards,
    setCardNumber(n, top) { scrapCalls.push(["count", n, top]); },
  },
  updateDamageDeckCount() {},
}, { player_id: "2", damage_card: { id: "88", type: "0" }, damage_deck_size: 0 });
assert.equal(JSON.stringify(scrapCalls), JSON.stringify([["remove", { autoUpdateCardNumber: false }], ["count", 1, null]]));


// A card that moves and then fires must show the shot after the move: every effect is queued into
// the animation chain, not played the moment the notification arrives.
const played = [];
const anim = label => ({ label, play() { played.push(label); } });
const fxStub = {
  chain: list => anim("chain(" + list.map(a => a.label).join(",") + ")"),
  combine: list => anim("combine(" + list.map(a => a.label).join(",") + ")"),
};
const seqNotifications = loadModule("notifications.js", {
  fx: fxStub,
  dom: { byId: () => ({}) },
  "dom-construct": { place() {}, destroy() {} },
  "dom-style": { set() {} },
  "dom-class": { add() {}, remove() {} },
  "dom-attr": { set() {}, get() {} },
  query: () => ({ forEach() {} }),
});
// notifications.js takes dojo/_base/fx as `baseFX` and dojo/fx as `fx`; both tails collide, so the
// fade helpers are stubbed on the same object.
fxStub.fadeIn = settings => anim("fadeIn");
fxStub.fadeOut = settings => anim("fadeOut");
fxStub.Animation = function (settings) { return anim("turn"); };

const chained = [];
seqNotifications.notif_cardPlayed.call({
  slideToObject: () => anim("slide"),
  getHeadingDegrees: () => 0,
  getObjectOnSeaboard: () => ({ heading: 1 }),
  _nextEffectId: () => 1,
  explosionAnimation: (x, y, extraClass) => anim(extraClass ? "blast:" + extraClass : "blast"),
  shotAnimation: () => anim("shot"),
  // Present so that firing effects played immediately show up in `played` ahead of the moves,
  // which is exactly what this test is here to rule out.
  animateExplosionAt: () => { played.push("blast-played-immediately"); },
  applyShipwreckEvents() {},
}, {
  player_id: "1",
  moveChain: [
    { type: "move", new_x: 1, new_y: 1 },
    { type: "fire_hit", fire_heading: 1, hit_x: 2, hit_y: 2 },
    { type: "move", new_x: 3, new_y: 1 },
    { type: "fire_miss", fire_heading: 1, miss_x: 4, miss_y: 1 },
    { type: "collision", collision_x: 5, collision_y: 1 },
  ],
  salvaged_shipwrecks: [],
});
assert.deepEqual(played, [
  "chain(slide,chain(shot,blast),slide,chain(shot,blast:soh_splash),blast:soh_ram)",
], "one chain plays, holding every effect in moveChain order");

// A row where nothing paid is affordable: the skip chip says so and is picked, so the player is
// not left hunting for the one enabled radio.
const nodes = {};
const node = (id, disabled) => (nodes[id] = {
  id, disabled, checked: false, dataset: {}, chipText: { textContent: "" },
  parentNode: { id: id + "_container", parentNode: { display: "" } },
});
const affordDialogs = loadModule("dialogs.js", {
  dom: { byId: id => nodes[id] },
  "dom-style": { get: container => container.display },
  query: (sel, container) => [nodes[container.id.replace("_container", "")].chipText],
});
const row = (fireDisabled) => new Map([["card_choice_0", [
  { name: "fire left", id: "fire", cost: { cannonball: 1 }, children: new Map() },
  { name: "skip", id: "skip", children: new Map() },
]]].map(([k, v]) => { node("fire", fireDisabled); node("skip", false); return [k, v]; }));

let tree = row(true);
assert.equal(affordDialogs._markUnaffordableRows(tree), true, "an unaffordable row ticks its skip");
assert.equal(nodes.skip.checked, true);
assert.equal(nodes.skip.chipText.textContent, "can’t afford");
assert.equal(affordDialogs._markUnaffordableRows(tree), false, "already ticked: nothing left to change");

tree = row(false);
assert.equal(affordDialogs._markUnaffordableRows(tree), false, "an affordable row is left alone");
assert.equal(nodes.skip.checked, false);
assert.equal(nodes.skip.chipText.textContent, "skip");

// Something else on the card stops needing the resources (its row got hidden): the automatic
// "can't afford" pick is taken back, leaving the row unanswered again.
tree = row(true);
affordDialogs._markUnaffordableRows(tree);
nodes.fire.disabled = false;
assert.equal(affordDialogs._markUnaffordableRows(tree), true, "an automatic pick is undone once affordable");
assert.equal(nodes.skip.checked, false);
assert.equal(nodes.skip.chipText.textContent, "skip");

// A skip the player picked themselves stays picked.
tree = row(false);
nodes.skip.checked = true;
assert.equal(affordDialogs._markUnaffordableRows(tree), false, "the player's own skip is left alone");
assert.equal(nodes.skip.checked, true);

// A free alternative (carronade) keeps the row open when the paid shot is out of reach.
node("fire", true); node("carronade", false); node("skip", false);
tree = new Map([["card_choice_0", [
  { name: "fire left", id: "fire", cost: { cannonball: 1 }, children: new Map() },
  { name: "carronade", id: "carronade", cost: {}, children: new Map() },
  { name: "skip", id: "skip", children: new Map() },
]]]);
assert.equal(affordDialogs._markUnaffordableRows(tree), false, "a free carronade leaves the row to the player");
assert.equal(nodes.skip.checked, false);

// Card play preview: the client's copy of the movement rules must agree with the server's.
{
  // The module runs in its own vm context, whose arrays fail strict deepEqual here: copy them out.
  const preview = loadModule("cardPreview.js");
  const simulateCardPlay = (...args) => JSON.parse(JSON.stringify(preview.simulateCardPlay(...args)));
  const N = 1, E = 2, S = 3, W = 4;
  const open = () => false;
  const routes = (marks) => marks.filter(m => m.type === "route").map(m => m.points);
  const only = (marks, type) => marks.filter(m => m.type === type).map(m => [m.x, m.y, m.heading]);

  // Seen on Studio: facing north at (1,5), "left" ended at (0,4) facing west.
  let marks = simulateCardPlay([{ action: "left" }], [], { x: 1, y: 5, heading: N }, open);
  assert.deepEqual(routes(marks), [[[1, 5], [1, 4], [0, 4]]], "left is one route bending round the corner");
  assert.deepEqual(marks.filter(m => m.type === "pivot"), [], "the pivot in left is shown by the bend, not an arc");
  assert.deepEqual(only(marks, "ghost"), [[0, 4, W]], "the ghost ship shows where the move ends");

  marks = simulateCardPlay([{ action: "forward" }], [], { x: 3, y: 0, heading: N }, open);
  assert.deepEqual(only(marks, "ghost"), [[3, 5, N]], "moving off the top edge comes back in at the bottom");
  assert.deepEqual(routes(marks), [[[3, 0], [3, -0.5]], [[3, 5.5], [3, 5]]],
    "a route off an edge stops at the edge and carries on from the opposite one");

  marks = simulateCardPlay([{ action: "forward" }, { action: "forward" }], [], { x: 2, y: 2, heading: E },
    (x, y) => x === 3 && y === 2);
  assert.deepEqual(marks.map(m => m.type), ["collision", "route"], "a ram stops the card and the ship does not move");
  assert.deepEqual(routes(marks), [[[2, 2], [2.55, 2]]], "the arrow runs on to the edge of the rammed square");

  const choice = [{ action: "choice", choices: [{ action: "pivot left" }, { action: "pivot right" }] }];
  assert.deepEqual(simulateCardPlay(choice, [], { x: 0, y: 0, heading: N }, open), [],
    "nothing is drawn for a choice not yet made");
  marks = simulateCardPlay(choice, ["pivot right"], { x: 0, y: 0, heading: N }, open);
  assert.deepEqual(only(marks, "ghost"), [[0, 0, E]], "the chosen option is what is drawn");
  assert.deepEqual(marks.filter(m => m.type === "pivot").map(m => [m.turn, m.from]), [["pivot right", N]],
    "a pivot on the spot gets its own arc, starting from the old heading");

  const fire = [{ action: "fire", range: 3, cost: { cannonball: 1 } }];
  marks = simulateCardPlay(fire, ["fire left"], { x: 2, y: 2, heading: N }, open);
  assert.deepEqual(only(marks, "chevron"), [[1, 2, W], [0, 2, W], [5, 2, W]], "a shot's range is marked, wrapping");
  assert.deepEqual(marks.find(m => m.type === "shot").lines,
    [[[1.65, 2], [1, 2], [0, 2], [-0.5, 2]], [[5.5, 2], [5, 2], [4.55, 2]]],
    "the shot line starts just outside the ship, breaks at the edge, and ends at the far edge of its range");
  assert.deepEqual(simulateCardPlay(fire, ["skip"], { x: 2, y: 2, heading: N }, open), [], "a skipped shot draws nothing");
  marks = simulateCardPlay([{ action: "forward" }, { action: "forward", cost: { sail: 1 } }], [null],
    { x: 2, y: 2, heading: N }, open);
  assert.deepEqual(marks.find((m) => m.type === "ghost"), { type: "ghost", x: 2, y: 1, heading: N },
    "an undecided paid forward is not drawn");

  const bothSides = [{ action: "2 x fire", range: 2, cost: { cannonball: 2 }, variants: [
    { name: "both sides", range: 1, count: 2, sides: ["left"], both_sides: true },
  ] }];
  marks = simulateCardPlay(bothSides, ["both sides"], { x: 2, y: 2, heading: N }, open);
  assert.deepEqual(only(marks, "chevron"), [[1, 2, W], [3, 2, E]], "both sides fires one shot each way");

  // Shots stop at what they hit, as SeaBoard::resolveCannonFire and Firing::resolveOneShot do.
  const board = (objects) => (x, y) => objects[x + "," + y] || null;
  const hits = (marks) => only(marks, "hit").map(([x, y]) => [x, y]);
  marks = simulateCardPlay(fire, ["fire left"], { x: 2, y: 2, heading: N }, board({ "0,2": "player_ship" }));
  assert.deepEqual(only(marks, "chevron"), [[1, 2, W]], "no chevrons past the ship hit");
  assert.deepEqual(hits(marks), [[0, 2]], "the first ship in line is hit");
  assert.deepEqual(marks.find(m => m.type === "shot").lines, [[[1.65, 2], [1, 2], [0, 2]]], "the shot line ends on its target");
  marks = simulateCardPlay(fire, ["fire left"], { x: 2, y: 2, heading: N }, board({ "1,2": "rock", "0,2": "player_ship" }));
  assert.deepEqual(hits(marks), [[1, 2]], "a rock stops the shot");

  const upgraded = (variant) => [{ action: "fire", range: 3, variants: [{ count: 1, sides: ["left", "right"], both_sides: false, ...variant }] }];
  const heavy = upgraded({ name: "heavy guns", range: 5, shot: "heavy" });
  marks = simulateCardPlay(heavy, ["heavy guns right"], { x: 0, y: 0, heading: N },
    board({ "1,0": "player_ship", "3,0": "player_ship", "4,0": "rock", "5,0": "player_ship" }));
  assert.deepEqual(hits(marks), [[1, 0], [3, 0], [4, 0]], "heavy guns go through ships and stop at a rock");

  const rocket = upgraded({ name: "rocket", range: 3, shot: "rocket" });
  marks = simulateCardPlay(rocket, ["rocket right"], { x: 0, y: 3, heading: N },
    board({ "2,3": "rock", "3,3": "player_ship", "2,2": "player_ship", "1,4": "rock", "4,3": "player_ship" }));
  assert.deepEqual(hits(marks), [[2, 3], [2, 2], [3, 3]], "a rocket explodes even on a rock, hitting ships all round");

  // The ship playing the card moves: its old square is empty and the shot can come back to it.
  marks = simulateCardPlay([{ action: "forward" }, ...upgraded({ name: "fire", range: 3, sides: ["aft"] })], ["fire aft"],
    { x: 2, y: 2, heading: N }, open);
  assert.deepEqual(hits(marks), [], "a shot back over the ship's starting square misses");
  marks = simulateCardPlay(rocket, ["rocket left"], { x: 2, y: 2, heading: N }, board({ "0,2": "rock" }));
  assert.deepEqual(hits(marks), [[0, 2]], "a rocket two squares off does not blast its own ship");
  marks = simulateCardPlay(rocket, ["rocket left"], { x: 2, y: 2, heading: N }, board({ "1,2": "rock" }));
  assert.deepEqual(hits(marks), [[1, 2], [2, 2]], "a rocket right alongside blasts its own ship");

  marks = simulateCardPlay([{ action: "backward" }], [], { x: 2, y: 0, heading: S }, open);
  assert.deepEqual(only(marks, "ghost"), [[2, 5, S]], "rowing backward moves astern, wrapping, without turning");

  assert.deepEqual(simulateCardPlay([{ action: "forward" }], ["pass"], { x: 0, y: 0, heading: N }, open), [],
    "passing the card shows nothing");
}

// Card tooltips print a card's wording, whatever its upgraded live actions say.
{
  const game = { ...loadModule("cardManager.js"), resourceIcon: (resource) => `[${resource}]` };
  const fire = { action: "fire", range: 3, cost: { cannonball: 1 } };
  const lines = (actions) => JSON.parse(JSON.stringify(game.printedCardLines(actions))); // out of the vm context
  assert.deepEqual(lines([{ action: "forward" }, { action: "forward", cost: { sail: 1 } }]),
    { types: ["sailing"], lines: ["1[sail]: Perform the extended maneuver as well."] });
  assert.deepEqual(lines([{ action: "forward" }, { action: "choice", cost: { sail: 1 }, choices: [{ action: "left" }, { action: "right" }] }]).lines,
    ["1[sail]: Perform the extended maneuver instead."]);
  assert.deepEqual(lines([{ action: "choice", choices: [fire, { action: "2 x fire", range: 2, cost: { cannonball: 2 } }] }]),
    { types: ["firing"], lines: ["1[cannonball]: Fire 1 cannon. Range 3", "2[cannonball]: Fire 2 cannon. Range 2"] });
  assert.deepEqual(lines([{ action: "forward" }, fire, { action: "choice", cost: { sail: 1 }, choices: [{ action: "sequence", actions: [{ action: "forward" }, fire] }] }]),
    { types: ["sailing", "firing"], lines: ["1[cannonball] each: Fire 1 cannon. Range 3", "1[sail]: Perform the extended maneuver instead."] },
    "a second shot on the extended maneuver is paid for each, and is one line");
  assert.deepEqual(lines([{ action: "choice", choices: [{ action: "pivot left" }, { action: "pivot 180", option_cost: { sail: 1 } }] }]),
    { types: ["pivot"], lines: ["1[sail]: Pivot 180°"] });
  assert.throws(() => game.cardTextPanel({ dataset: {} }), /Card face without a card/);
}

// On touch, a scrap or discard pick shows the card's text and still selects; playing stays with the dialog.
{
  const tap = (selector) => {
    const game = {
      ...loadModule("cardManager.js", {}, {
        window: { matchMedia: () => ({ matches: false }) },
        document: { addEventListener() {} },
        setTimeout() {},
      }),
      hideCardHoverZoom() {},
      showCardHoverZoom() { result.shown = true; },
    };
    const result = { shown: false, stopped: false };
    const listeners = {};
    const face = {
      dataset: {}, classList: { contains: () => false },
      setAttribute() {}, addEventListener: (type, listener) => { listeners[type] = listener; },
      closest: (query) => query === selector || query === '.soh_seasofhavoc-card[data-side="front"]' ||
        (selector === ".soh_card_pick .bga-cards_selectable-stock" && query === ".bga-cards_selectable-stock"),
    };
    game.setupCardPreview(face);
    listeners.click({ stopPropagation() { result.stopped = true; } });
    return result;
  };
  assert.deepEqual({ ...tap(".soh_card_pick .bga-cards_selectable-stock") }, { shown: true, stopped: false });
  assert.deepEqual({ ...tap(".bga-cards_selectable-stock") }, { shown: false, stopped: false });
  assert.deepEqual({ ...tap("none") }, { shown: true, stopped: true });
}

// Rowing labels its discards as they are picked, and the first one picked ends up on top.
{
  let selection = [{ id: 5 }];
  let sent;
  const handCards = {};
  const labelled = () => Object.fromEntries(Object.entries(handCards).filter(([, el]) => "rowOrder" in el.dataset).map(([id, el]) => [id, el.dataset.rowOrder]));
  const rowing = loadModule("dialogs.js", {}, {
    document: {
      querySelector: () => null,
      querySelectorAll: () => Object.values(handCards).filter((el) => "rowOrder" in el.dataset),
    },
  });
  const game = {
    ...rowing,
    _rowDiscards: [],
    playerHand: { getSelection: () => selection },
    cardsManager: { getCardElement: (card) => (handCards[card.id] ??= { dataset: {} }) },
    cancelRowing() {},
    bgaPerformAction: (name, args) => { sent = args; },
  };
  game._syncRowDiscards();
  assert.deepEqual(labelled(), { 5: "1 - top of discard" });
  selection = [{ id: 3 }, { id: 5 }];
  game._syncRowDiscards();
  assert.deepEqual(labelled(), { 5: "1 - top of discard", 3: "2" }, "the stock's own order doesn't matter");
  selection = [{ id: 3 }];
  game._syncRowDiscards();
  assert.deepEqual(labelled(), { 3: "1 - top of discard" }, "unselecting renumbers");
  selection = [{ id: 3 }, { id: 5 }];
  game._syncRowDiscards();
  assert.deepEqual(labelled(), { 3: "1 - top of discard", 5: "2" });
  game._sendRow(["forward"]);
  assert.deepEqual([sent.discard_card_id_1, sent.discard_card_id_2], [5, 3], "the server puts its second card on top");
  game._rowDiscards = [];
  game._labelRowDiscards();
  assert.deepEqual(labelled(), {}, "labels go when rowing ends");
}

// Card text and logs share their icon markers.
{
  const game = { ...utils, skiffSvgHtml: () => "<svg></svg>" };
  assert.equal(game.iconifyMarkers("pay 2 [cannonball]"), "pay 2 " + utils.resourceIcon("cannonball"));
  assert.match(game.iconifyMarkers("gain [any]"), /aria-label="any resource".*sail.*\/.*cannonball.*\/.*doubloon/);
  assert.match(game.iconifyMarkers("[skiff]"), /aria-label="skiff".*<svg>/);
  assert.equal(game.iconifyMarkers("[other] text"), "[other] text");
}
