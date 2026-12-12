/**
 *------
 * SeasOfHavoc implementation : © Peter Gorniak
 *
 * This code has been produced on the BGA studio platform for use on http://boardgamearena.com.
 * See http://en.boardgamearena.com/#!doc/Studio for more information.
 * -----
 */

/**
 * Seas of Havoc - Card Purchases Module
 * Card purchase logic and UI
 */

define([
  "dojo/dom-class",
  "dojo/dom-construct",
  "dojo/dom-style",
  "dojo/dom-attr",
  "dojo/html",
  "dojo/_base/lang",
  "dojo/query",
  g_gamethemeurl + "modules/js/constants.js",
], function (domClass, domConstruct, domStyle, attr, html, lang, query, Constants) {
  // Debug logging only in Studio (see constants.js).
  const console = Constants.console;

  return {
    /**
     * Update card purchase buttons on market cards
     */
    updateCardPurchaseButtons: function (create) {
      console.groupCollapsed("update card purchase buttons");

      // Check if player has completed purchases
      if (this.gamedatas && this.gamedatas.player_has_completed_purchases) {
        console.log("Player has completed purchases, skipping purchase button creation");
        return;
      }

      var purchasedEntries = this.cards_purchased || [];
      var pending_card_ids = purchasedEntries.map(function (e) {
        return typeof e === "object" ? e.card_id : e;
      });

      for (const [slot, numbers] of Object.entries(this.islandSlots)) {
        if (slot == "market") {
          for (const [number, info] of Object.entries(numbers)) {
            const occupant = info.occupying_player_id;
            if (occupant == this.player_id) {
              var button_id = "purchase_button_" + number;
              console.log("number " + number + " is ours");
              var slot_card = null;
              var slotnum = number;

              var slot_id = "market_slot_n" + number.substring(1);
              if (!this.market.slots || !this.market.slots[slot_id]) {
                throw new Error("SlotStock slot not found: " + slot_id);
              }

              var slot_index = parseInt(number.substring(1)) - 1;
              var market_array = Array.isArray(this.gamedatas.market)
                ? this.gamedatas.market
                : Object.values(this.gamedatas.market);

              if (market_array.length <= slot_index || !market_array[slot_index]) {
                console.log(
                  "No card at slot position " + number + " (index " + slot_index + "), skipping purchase button",
                );
                continue;
              }

              var card_data = market_array[slot_index];

              for (const cardspec of this.market.getCards()) {
                if (String(cardspec.id) == String(card_data.id)) {
                  slot_card = cardspec;
                  console.log("Found card " + slot_card.id + " in slot " + number);
                  break;
                }
              }

              if (!slot_card) {
                console.log(
                  "Card spec not found for card ID " +
                    card_data.id +
                    " in slot " +
                    number +
                    ", skipping purchase button",
                );
                continue;
              }

              var card_element = this.cardsManager.getCardElement(slot_card);
              if (!card_element) {
                console.log(
                  "Card element not found for card " +
                    slot_card.id +
                    " in slot " +
                    number +
                    ", skipping purchase button",
                );
                continue;
              }

              if (pending_card_ids.indexOf(slot_card.id) !== -1) {
                console.log("Card " + slot_card.id + " is already purchased, skipping purchase button");
                continue;
              }

              console.log(slot_card);
              var card = this.playable_cards[slot_card.type];
              console.log(card);

              if (create) {
                // Remove any existing button for this slot first
                var existing_button = $(button_id);
                if (existing_button) {
                  domConstruct.destroy(existing_button);
                }

                var cardIdValue = String(slot_card.id);
                var purchase_button = this.purchaseButtonHtml({
                  id: button_id,
                  slotnumber: slotnum,
                  cardid: cardIdValue,
                });

                // Get the SlotStock's slot element
                var slot_container = this.market.slots[slot_id];
                if (!slot_container) {
                  console.error("Slot container not found for: " + slot_id);
                  continue;
                }

                // Ensure slot container has position:relative for absolute positioning
                domStyle.set(slot_container, "position", "relative");

                // Place button at end of slot container
                domConstruct.place(purchase_button, slot_container);
              }

              var buttonNodes = query("#" + button_id);

              buttonNodes.forEach(function (node) {
                if (node._purchaseHandler) {
                  node._purchaseHandler.remove();
                }
              });

              var handler = buttonNodes.on("click", lang.hitch(this, "onClickPurchaseButton"));

              buttonNodes.forEach(function (node) {
                node._purchaseHandler = handler;
              });

              if (!this.canPlayerAfford(card.cost)) {
                console.log("disabling");
                buttonNodes.forEach(function (node) {
                  domClass.add(node, "disabled");
                  html.set(node, _("Cannot Afford"));
                });
              } else {
                console.log("enabling purchase button");
                buttonNodes.forEach(function (node) {
                  domClass.remove(node, "disabled");
                  html.set(node, _("Purchase Card"));
                });
              }
            }
          }
        }
      }
      console.groupEnd();
    },

    /**
     * Timely Trading: the island phase purchase button on each market card, buying straight away.
     * A booty token can help pay; the Merchant's doubloons stand in for whatever is still short.
     */
    addTimelyTradingPurchaseButtons: function () {
      this.assertNoStrayMarketCards("at Timely Trading");
      query(".soh_purchase_card_button").forEach(domConstruct.destroy);
      // The substitution that gets the most out of the booty token (its doubloons stand in too).
      const bestWithBooty = (cost) => {
        let best = null;
        for (const c of this.merchantSubstitutions(cost, true)) {
          const sub = this.merchantCost(cost, c.cb, c.sail);
          const tokenRes = this.getMyBootyTokenRes(sub);
          if (!this.bootyOverlapsCost(tokenRes, sub)) continue;
          const resolved = this.resolveBootyResources(tokenRes, sub);
          const covered = Object.keys(sub).reduce((n, r) => n + Math.min(resolved[r] || 0, sub[r]), 0);
          if (!best || covered > best.covered) best = { ...c, cost: sub, covered };
        }
        return best;
      };
      for (const slot_card of this.market.getCards()) {
        const cost = this.playable_cards[slot_card.type].cost || {};
        const withBooty = bestWithBooty(cost);
        const withoutBooty = this.merchantSubstitutions(cost, false)[0];
        const slot_id = this.marketSlotMap[slot_card.id];
        const button = domConstruct.place(
          this.purchaseButtonHtml({
            id: "purchase_button_" + slot_id,
            slotnumber: slot_id.replace("market_slot_", ""),
            cardid: String(slot_card.id),
          }),
          this.market.slots[slot_id],
        );
        if (!withBooty && !withoutBooty) {
          button.classList.add("disabled");
          button.textContent = _("Cannot Afford");
          continue;
        }
        // The Merchant's doubloons stand in automatically here, so say so: otherwise the card looks
        // unaffordable. (With a booty token on offer, this is the price without it.)
        const subs = withoutBooty || withBooty;
        const swaps = [["cb", "cannonball"], ["sail", "sail"]]
          .filter(([key]) => subs[key] > 0)
          .map(([key, resource]) => subs[key] + " " + this.resourceIcon("doubloon") + " " + _("as") + " " + this.resourceIcon(resource));
        if (swaps.length) button.innerHTML += " (" + swaps.join(", ") + ")";
        const send = (useBooty) => {
          const subs = useBooty ? withBooty : withoutBooty;
          const args = { card_id: slot_card.id, doubloons_as_cannonballs: subs.cb, doubloons_as_sails: subs.sail };
          if (useBooty) args.use_booty_card_id = this.getMyBootyTokenId(withBooty.cost);
          this.bgaPerformAction("actTimelyTradingPurchaseCard", args);
        };
        button.addEventListener("click", () =>
          withBooty
            ? this._sendWithOptionalBooty(withBooty.cost, send, _("Use your booty token to help pay for this card?"), !!withoutBooty)
            : send(false),
        );
      }
    },

    /**
     * Workshop: an "Activate" button under each upgrade the player can afford (the server only
     * offers those), with the upgrade cards scrolled into view.
     */
    addUpgradeActivationButtons: async function (upgrades) {
      // On a page load the cards are still animating into their slots, inside a wrapper the
      // animation removes when it ends - taking any button placed next to the card with it.
      await this.upgradeCardsPlaced;
      if (!this.gamedatas.gamestate.args?.pending_workshop) {
        return; // chosen or gone while waiting
      }
      for (const upgrade of upgrades) {
        const card = this.nonPlayableCardsManager.getCardElement({ id: `upgrade-${upgrade.upgrade_key}` });
        domStyle.set(card.parentElement, "position", "relative");
        const button = domConstruct.create(
          "a",
          { class: "bgabutton bgabutton_blue soh_purchase_card_button soh_upgrade_activation_button", innerHTML: _("Activate") },
          card.parentElement,
        );
        button.addEventListener("click", () =>
          this.payWithOptionalBooty(upgrade.cost, "actActivateShipUpgrade", { upgrade_key: upgrade.upgrade_key }),
        );
      }
      $("upgrades_stock").classList.add("soh_choosing_upgrade");
      $("upgrades_wrap").scrollIntoView({ behavior: "smooth", block: "center" });
    },

    clearUpgradeActivationButtons: function () {
      query(".soh_upgrade_activation_button").forEach(domConstruct.destroy);
      $("upgrades_stock").classList.remove("soh_choosing_upgrade");
    },

    /**
     * Handle purchase button click
     */
    onClickPurchaseButton: function (event) {
      console.groupCollapsed("card purchase button clicked");
      event.preventDefault();

      const source = event.target || event.srcElement;
      const slotnumber = source.dataset.slotnumber;
      const card_id = source.dataset.cardid;

      if (!card_id) {
        console.error("Card ID not found on button for slotnumber: " + slotnumber);
        console.groupEnd();
        return;
      }

      var slot_card = this.market.getCards().find((card) => card.id == card_id);
      if (!slot_card) {
        console.error("Card not found in market for card_id: " + card_id);
        console.groupEnd();
        return;
      }

      var card = this.playable_cards[slot_card.type];
      if (!card) {
        console.error("Playable card not found for type: " + slot_card.type);
        console.groupEnd();
        return;
      }

      // Merchant ability: choose how many doubloons to substitute for cannonballs and/or sails
      var cannonballCost = card.cost.cannonball || 0;
      var sailCost = card.cost.sail || 0;
      if (this.player_captain === "merchant" && (cannonballCost > 0 || sailCost > 0)) {
        var combinations = this.merchantSubstitutions(card.cost, true);
        if (combinations.length > 1) {
          this._pendingMerchantPurchase = { slot_card: slot_card, card: card, slotnumber: slotnumber, combinations: combinations };
          this.setClientState("client_merchantSubstitute", {
            descriptionmyturn: _("Choose how many doubloons to substitute (Merchant ability)"),
          });
          console.groupEnd();
          return;
        }
        if (combinations.length === 1) {
          this._pendingDoubloonsAsCannonballs = combinations[0].cb;
          this._pendingDoubloonsAsSails = combinations[0].sail;
        }
      }

      this.onClickPurchaseButton_afterMerchant(slot_card, card, slotnumber);
      console.groupEnd();
    },

    /**
     * Finalize a card purchase: move card, spend resources, record in cards_purchased.
     */
    _finalizePurchase: function (slot_card, card, slotnumber, useBooty) {
      var doubloonsAsCannonballs = this._pendingDoubloonsAsCannonballs || 0;
      var doubloonsAsSails = this._pendingDoubloonsAsSails || 0;
      this._pendingDoubloonsAsCannonballs = 0;
      this._pendingDoubloonsAsSails = 0;
      var effectiveCost = this.merchantCost(card.cost, doubloonsAsCannonballs, doubloonsAsSails);

      var bootyId = null;
      if (useBooty) {
        var tokenRes = this.getMyBootyTokenRes(effectiveCost);
        bootyId = this.getMyBootyTokenId(effectiveCost);
        var bootyResolved = this.resolveBootyResources(tokenRes, effectiveCost);
        var msg = this.formatBootyUsageMessage(bootyResolved, effectiveCost);
        if (msg) this.showMessage(msg, "info");
        // Whatever the token has left can go toward another card bought this phase.
        this._purchaseBooty = { id: bootyId, res: this.bootyLeftover(tokenRes, effectiveCost) };
        this.consumeBootyToken(bootyId);
        effectiveCost = this.computeEffectiveCost(effectiveCost, bootyResolved);
      }

      this.playerSpendResources(effectiveCost);

      var purchase_button = query(`.soh_purchase_card_button[data-slotnumber="${slotnumber}"]`)[0];
      if (purchase_button) {
        domConstruct.destroy(purchase_button);
      }

      var skiff_slot_id = "skiff_slot_market_" + slotnumber;
      var skiff_slot = $(skiff_slot_id);
      if (skiff_slot) {
        query(".soh_skiff", skiff_slot).forEach(domConstruct.destroy);
        domClass.add(skiff_slot, "soh_unoccupied");
        domStyle.set(skiff_slot, "display", "none");
        if (this.islandSlots && this.islandSlots.market && this.islandSlots.market[slotnumber]) {
          this.islandSlots.market[slotnumber].occupying_player_id = null;
        }
      }

      this.playerHand.addCard({
        id: slot_card.id,
        type: slot_card.type,
        location: "hand",
      });

      this.market.removeCard(slot_card);

      var entry = {
        card_id: slot_card.id,
        slot_card: { id: slot_card.id, type: slot_card.type },
        slotnumber: slotnumber,
        doubloons_as_cannonballs: doubloonsAsCannonballs,
        doubloons_as_sails: doubloonsAsSails,
      };
      if (useBooty) {
        entry.use_booty_card_id = bootyId;
      }
      this.cards_purchased.push(entry);

      // Re-evaluate buttons after resources and booty state are fully updated
      this.updateCardPurchaseButtons(false);
    },

    /**
     * Called from onUpdateActionButtons for client_bootyPurchaseConfirm state.
     */
    onBootyPurchaseYes: function () {
      var ctx = this._pendingPurchase;
      this._pendingPurchase = null;
      this._restoringFromBootyConfirm = true;
      this.restoreServerGameState();
      this._restoringFromBootyConfirm = false;
      if (ctx) {
        this._finalizePurchase(ctx.slot_card, ctx.card, ctx.slotnumber, true);
      }
    },

    onBootyPurchaseNo: function () {
      var ctx = this._pendingPurchase;
      this._pendingPurchase = null;
      this._restoringFromBootyConfirm = true;
      this.restoreServerGameState();
      this._restoringFromBootyConfirm = false;
      if (ctx) {
        this._finalizePurchase(ctx.slot_card, ctx.card, ctx.slotnumber, false);
      }
    },

    onMerchantSubstituteChosen: function (cb, sail) {
      var ctx = this._pendingMerchantPurchase;
      this._pendingMerchantPurchase = null;
      this._pendingDoubloonsAsCannonballs = cb;
      this._pendingDoubloonsAsSails = sail;
      this._restoringFromBootyConfirm = true;
      this.restoreServerGameState();
      this._restoringFromBootyConfirm = false;
      if (ctx) {
        this.onClickPurchaseButton_afterMerchant(ctx.slot_card, ctx.card, ctx.slotnumber);
      }
    },

    onMerchantSubstituteCancel: function () {
      this._pendingMerchantPurchase = null;
      this._pendingDoubloonsAsCannonballs = 0;
      this._pendingDoubloonsAsSails = 0;
      this._restoringFromBootyConfirm = true;
      this.restoreServerGameState();
      this._restoringFromBootyConfirm = false;
    },

    /**
     * Continue purchase flow after Merchant substitution has been chosen.
     * This runs the booty-token check and finalization.
     */
    onClickPurchaseButton_afterMerchant: function (slot_card, card, slotnumber) {
      // Check if player has booty value left with resources that overlap this card's cost
      var cost = this.merchantCost(card.cost, this._pendingDoubloonsAsCannonballs || 0, this._pendingDoubloonsAsSails || 0);
      var tokenRes = this.getMyBootyTokenRes(cost);
      var bootyOverlap = this.bootyOverlapsCost(tokenRes, cost);

      if (bootyOverlap) {
        var canAffordWithout = this.canPlayerAfford(cost, false, false);

        if (!canAffordWithout) {
          this._finalizePurchase(slot_card, card, slotnumber, true);
          return;
        }

        this._pendingPurchase = { slot_card: slot_card, card: card, slotnumber: slotnumber };
        this.setClientState("client_bootyPurchaseConfirm", {
          descriptionmyturn: _("Use your booty token to help pay for this card?"),
        });
        return;
      }

      this._finalizePurchase(slot_card, card, slotnumber, false);
    },

    onBootyPurchaseCancel: function () {
      this._pendingPurchase = null;
      this._restoringFromBootyConfirm = true;
      this.restoreServerGameState();
      this._restoringFromBootyConfirm = false;
    },

    /**
     * End Purchase Phase. If a market card the player could still afford is left unbought, warn
     * first: the confirm button counts down and fires on its own, Cancel goes back to buying
     * without losing the purchases made so far.
     */
    onCompletePurchasesClicked: function (event) {
      console.log("onCompletePurchasesClicked");
      console.log(this.cards_purchased);
      const submit = () => this._submitCompletePurchases(this.cards_purchased);
      // The market purchase buttons are kept "disabled" exactly when the card is unaffordable.
      if (query(".soh_purchase_card_button:not(.disabled):not(.soh_upgrade_activation_button)").length === 0) {
        submit();
        return;
      }
      this.statusBar.removeActionButtons();
      this.statusBar.setTitle(_("You can still afford cards you have not purchased. They will not be bought."));
      this.statusBar.addActionButton(_("End Purchase Phase"), submit, { autoclick: true });
      this.statusBar.addActionButton(_("Keep purchasing"), () => {
        this._restoringFromBootyConfirm = true;
        this.restoreServerGameState();
        this._restoringFromBootyConfirm = false;
      }, { color: "alert" });
    },

    _submitCompletePurchases: function (cardsPayload) {
      if (!cardsPayload || cardsPayload.length === 0) {
        cardsPayload = [];
      }
      query(".soh_purchase_card_button").forEach(domConstruct.destroy);
      this.bgaPerformAction("actCompletePurchases", {
        cards_purchased: JSON.stringify(cardsPayload),
      });
    },

    _savePurchaseSnapshot: function () {
      this._purchaseSnapshot = {
        resources: JSON.parse(JSON.stringify(this.resources)),
        booty_tokens: JSON.parse(JSON.stringify(this.booty_tokens || [])),
        marketOccupancy: {},
      };
      if (this.islandSlots && this.islandSlots.market) {
        for (var num in this.islandSlots.market) {
          this._purchaseSnapshot.marketOccupancy[num] = this.islandSlots.market[num].occupying_player_id;
        }
      }
    },

    onRestartPurchasesClicked: function () {
      var snap = this._purchaseSnapshot;
      if (!snap) {
        window.location.reload();
        return;
      }

      for (var i = this.cards_purchased.length - 1; i >= 0; i--) {
        var entry = this.cards_purchased[i];
        this.playerHand.removeCard({ id: entry.slot_card.id, type: entry.slot_card.type });
        this.market.addCard({ id: entry.slot_card.id, type: entry.slot_card.type, location: "market" });
      }

      this.resources = JSON.parse(JSON.stringify(snap.resources));
      this.updateResources(this.resources);

      this.booty_tokens = JSON.parse(JSON.stringify(snap.booty_tokens));
      this.updateMyBootyToken();

      if (this.islandSlots && this.islandSlots.market) {
        for (var num in snap.marketOccupancy) {
          this.islandSlots.market[num].occupying_player_id = snap.marketOccupancy[num];
        }
      }

      this.cards_purchased = [];
      this._purchaseBooty = null;
      this._pendingDoubloonsAsCannonballs = 0;
      this._pendingDoubloonsAsSails = 0;

      query(".soh_purchase_card_button").forEach(domConstruct.destroy);
      this.updateCardPurchaseButtons(true);

      this.updateIslandSlots(this.islandSlots, this.gamedatas.players);
      this.positionMarketSkiffSlots();
    },
  };
});
