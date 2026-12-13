<?php

/**
 *------
 * SeasOfHavoc implementation : © Peter Gorniak
 *
 * This code has been produced on the BGA studio platform for use on http://boardgamearena.com.
 * See http://en.boardgamearena.com/#!doc/Studio for more information.
 * -----
 */

namespace Bga\Games\SeasOfHavoc\States;

use Bga\GameFramework\Actions\Types\JsonParam;
use Bga\GameFramework\States\GameState;
use Bga\GameFramework\States\PossibleAction;
use Bga\GameFramework\StateType;

/**
 * Nimble Hull: the card's first resolution collided. With the collision resolved (ram, pivot, the
 * shot at the next outline), the player may resolve the maneuver again, choosing its options afresh.
 */
class NimbleHullRepeat extends GameState
{
    public function __construct(protected \SeasOfHavoc $game)
    {
        parent::__construct(
            $game,
            id: STATE_NIMBLE_HULL_REPEAT,
            type: StateType::ACTIVE_PLAYER,
            name: 'nimbleHullRepeat',
            description: clienttranslate('Sea Phase: ${actplayer} may use Nimble Hull to resolve the maneuver again'),
            descriptionMyTurn: clienttranslate('Sea Phase: ${you} may use Nimble Hull to resolve the maneuver again'),
        );
    }

    public function getArgs(): array
    {
        return $this->game->argNimbleHullRepeat();
    }

    public function zombie(int $playerId): mixed
    {
        return $this->game->zombieNimbleHullRepeat($playerId);
    }

    #[PossibleAction]
    public function actNimbleHullRepeat(#[JsonParam] array $decisions, ?int $use_booty_card_id = null): mixed
    {
        return $this->game->actNimbleHullRepeat($decisions, $use_booty_card_id);
    }

    #[PossibleAction]
    public function actSkipNimbleHullRepeat(): mixed
    {
        return $this->game->actSkipNimbleHullRepeat();
    }
}
