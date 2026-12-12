<?php declare(strict_types=1);

use Bga\Games\SeasOfHavoc\CardActionOutcome;
use Bga\Games\SeasOfHavoc\PrimitiveCardPlayAction;
use PHPUnit\Framework\TestCase;
require_once __DIR__ . '/RebelAndTreasureSeekerCardAbilityTest.php';

class NimbleHullUT extends RebelAndTreasureSeekerCardUT
{
    public array $moves = [];
    public array $used = [];
    /** The move (1-based) that collides, if any. */
    public ?int $collideOnMove = null;
    public function processSimpleAction(PrimitiveCardPlayAction $action_type): CardActionOutcome {
        $this->moves[] = $action_type->value;
        return new CardActionOutcome(collisionOccurred: count($this->moves) === $this->collideOnMove);
    }
    public function getActiveShipUpgrades($player_id): array {
        return $player_id == 1 ? ['sloop_of_war_nimble_hull' => true] : [];
    }
    public function hasUsedUpgradeThisPhase($player_id, string $upgrade_key): bool {
        return isset($this->used[$player_id][$upgrade_key]);
    }
    public function markUpgradeUsedThisPhase($player_id, string $upgrade_key): void {
        $this->used[$player_id][$upgrade_key] = true;
    }
    public function clearUpgradeUses(array $upgrade_keys): void { $this->used = []; }
    public function getFirstPlayerTokenOwner() { return 1; }
    public function getPlayerCaptain($player_id) { return 'rebel'; }
    public function getPlayerInfo(?int $player_id = null) { return $this->players; }
}

final class NimbleHullTest extends TestCase
{
    public function testUpgradedCardDecisionNamesAreSafeForJsonParam(): void {
        $game = new NimbleHullUT();
        // The BGA stub doesn't validate JsonParam strings; keep submitted names punctuation-free.
        $check = function (array $actions) use (&$check): void {
            foreach ($actions as $action) {
                $this->assertMatchesRegularExpression('/^[a-zA-Z0-9 _-]+$/D', $action['name'] ?? $action['action']);
                $check($action['choices'] ?? []);
                $check($action['actions'] ?? []);
            }
        };
        foreach ($game->upgradedPlayableCards('1') as $card) {
            $check($card['actions']);
        }
    }

    private function card(NimbleHullUT $game, int $imageId): array {
        return array_values(array_filter($game->playable_cards, fn($c) => $c['image_id'] === $imageId))[0];
    }

    public function testRepeatedNestedManeuversConsumeSeparateDecisions(): void {
        $game = new NimbleHullUT();
        $actions = $game->upgradedCardActions($this->card($game, 22), '1');
        $outcome = $game->processCardActions($actions, [SeasOfHavoc::NIMBLE_HULL_CHOICE, 'forward', 'skip', 'right']);
        $this->assertSame(['forward', 'forward', 'pivot right', 'forward'], $game->moves);
        $this->assertSame([], $outcome->cost);
        $this->assertTrue($game->hasUsedUpgradeThisPhase('1', 'sloop_of_war_nimble_hull'));
    }

    public function testOptionalForwardOnFirstManeuverDoesNotConsumeSecondManeuversSkip(): void {
        $game = new NimbleHullUT();
        $actions = $game->upgradedCardActions($this->card($game, 0), '1');
        $outcome = $game->processCardActions($actions, [SeasOfHavoc::NIMBLE_HULL_CHOICE, 'forward', 'skip']);
        $this->assertSame(['forward', 'forward', 'forward'], $game->moves);
        $this->assertSame(['sail' => 1], $outcome->cost);
    }

    /** Collide on the first maneuver, pivot, then resolve the card again (FAQ, Nimble Hull). */
    public function testCollisionOnTheFirstManeuverResolvesTheCardAgain(): void {
        $game = new NimbleHullUT();
        $game->collideOnMove = 1;
        $type = array_key_first(array_filter($game->playable_cards, fn($c) => $c['image_id'] === 22));
        $actions = $game->upgradedCardActions($game->playable_cards[$type], '1');
        $outcome = $game->processCardActions($actions, [SeasOfHavoc::NIMBLE_HULL_CHOICE, 'forward', 'skip', 'right']);
        $this->assertTrue($outcome->collisionOccurred);
        $this->assertTrue($outcome->nimbleRepeatPending);
        $this->assertSame(['forward'], $game->moves, 'the collision ends the first maneuver');

        $game->setGameStateValue('nimble_hull_repeat_card_type', $type);
        $this->assertSame(STATE_NIMBLE_HULL_REPEAT, $game->stNextPlayerSeaPhase());
        $this->assertSame($type, $game->argNimbleHullRepeat()['card_type']);
        // Nimble Hull is used up: the repeat is the card as printed, with fresh choices.
        $this->assertSame(STATE_NEXT_PLAYER_SEA_PHASE, $game->actNimbleHullRepeat(['right']));
        $this->assertSame(['forward', 'forward', 'pivot right', 'forward'], $game->moves);
        $this->assertSame(0, (int) $game->getGameStateValue('nimble_hull_repeat_card_type'));
    }

    /** The card resolves as usual, firing included; then only its maneuver repeats (FAQ). */
    public function testTheCardFiresOnTheFirstResolutionAndTheRepeatIsManeuverOnly(): void {
        $game = new NimbleHullUT();
        $type = array_key_first(array_filter($game->playable_cards, fn($c) => $c['image_id'] === 41));
        $isFire = fn($a) => in_array($a['action'] instanceof PrimitiveCardPlayAction ? $a['action']->value : $a['action'], ['fire', 'fire2', 'fire3'], true);
        $twice = $game->upgradedCardActions($game->playable_cards[$type], '1')[0]['choices'][1]['actions'];
        $this->assertTrue($twice[0]['nimble_first_pass']);
        $this->assertNotEmpty(array_filter($twice[0]['actions'], $isFire), 'the first resolution fires');
        $this->assertEmpty(array_filter(array_slice($twice, 1), $isFire), 'the repeat does not');

        $game->useNimbleHull('1');
        $game->setGameStateValue('nimble_hull_repeat_card_type', $type);
        $repeat = $game->argNimbleHullRepeat()['actions'];
        $this->assertNotEmpty($repeat);
        $this->assertEmpty(array_filter($repeat, $isFire), 'the repeat after a collision does not fire either');
    }

    public function testCollisionOnTheRepeatDoesNotResolveAThirdTime(): void {
        $game = new NimbleHullUT();
        $game->collideOnMove = 2;
        $type = array_key_first(array_filter($game->playable_cards, fn($c) => $c['image_id'] === 22));
        $actions = $game->upgradedCardActions($game->playable_cards[$type], '1');
        $outcome = $game->processCardActions($actions, [SeasOfHavoc::NIMBLE_HULL_CHOICE, 'forward', 'skip', 'right']);
        $this->assertTrue($outcome->collisionOccurred);
        $this->assertFalse($outcome->nimbleRepeatPending);
    }

    public function testSkippingTheRepeatEndsTheCard(): void {
        $game = new NimbleHullUT();
        $game->setGameStateValue('nimble_hull_repeat_card_type', 5);
        $this->assertSame(STATE_NEXT_PLAYER_SEA_PHASE, $game->actSkipNimbleHullRepeat());
        $this->assertSame(0, (int) $game->getGameStateValue('nimble_hull_repeat_card_type'));
    }

    public function testImprovisationCanUseNimbleHullOnCopiedSailingCard(): void {
        $game = new NimbleHullUT();
        $game->runEngine = true;
        $type = array_key_first(array_filter($game->playable_cards, fn($c) => $c['image_id'] === 22));
        $id = $game->addCard($type, 'player_discard');
        $game->start('improvisation');
        $game->actResolveCaptainCard(['card_id' => $id], [SeasOfHavoc::NIMBLE_HULL_CHOICE, 'forward', 'skip', 'right']);
        $this->assertSame(['forward', 'forward', 'pivot right', 'forward'], $game->moves);
        $game->resolvePendingSeafeatures();
        $this->assertSame(1, $game->seaEffects);
        $this->assertSame($type, (int) $game->getGameStateValue('pending_card_flag_type'));
    }

    public function testNewSeaPhaseRestoresNimbleHullInTheClientCardDefinitions(): void {
        $game = new NimbleHullUT();
        $game->useNimbleHull('1');
        $game->bga->notify->sent = [];
        $game->stSeaPhaseSetup();
        $updates = array_values(array_filter($game->bga->notify->sent, fn($n) => $n['type'] === 'playableCardsUpdated'));
        $this->assertCount(1, $updates);
        $this->assertSame(1, (int) $updates[0]['player_id']);
        $this->assertSame(SeasOfHavoc::NIMBLE_HULL_CHOICE, $updates[0]['playable_cards'][1]['actions'][0]['choices'][1]['name']);
    }

    /** A first player who scrapped their whole hand at the island has no sea turns: the lead passes on. */
    public function testSeaPhaseStartsWithTheFirstPlayerOnlyIfTheyHaveCards(): void {
        $game = new NimbleHullUT();
        $this->assertSame(STATE_NEXT_PLAYER_SEA_PHASE, $game->stSeaPhaseSetup());
        $game->addCard(array_key_first($game->playable_cards), 'hand', 1);
        $this->assertSame("", $game->stSeaPhaseSetup());
    }
}
