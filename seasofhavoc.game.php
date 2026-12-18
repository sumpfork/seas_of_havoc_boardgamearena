<?php

/**
 *------
 * BGA framework: © Gregory Isabelli <gisabelli@boardgamearena.com> & Emmanuel Colin <ecolin@boardgamearena.com>
 * SeasOfHavoc implementation : © Peter Gorniak
 *
 * This code has been produced on the BGA studio platform for use on http://boardgamearena.com.
 * See http://en.boardgamearena.com/#!doc/Studio for more information.
 * -----
 *
 * seasofhavoc.game.php
 *
 * This is the main file for your game logic.
 *
 * In this PHP file, you are going to defines the rules of the game.
 *
 */

use Bga\GameFramework\Table;
use Bga\Games\SeasOfHavoc\Heading;
use Bga\Games\SeasOfHavoc\PrimitiveCardPlayAction;
use Bga\Games\SeasOfHavoc\SeaBoard;
use Bga\Games\SeasOfHavoc\Resources;
use Bga\Games\SeasOfHavoc\Decks;
use Bga\Games\SeasOfHavoc\BootyAndShipwrecks;
use Bga\Games\SeasOfHavoc\ShipUpgradeRules;
use Bga\Games\SeasOfHavoc\CaptainAbilities;
use Bga\Games\SeasOfHavoc\IslandPhase;
use Bga\Games\SeasOfHavoc\CardPlay;
use Bga\Games\SeasOfHavoc\ZombieMoves;
use Bga\Games\SeasOfHavoc\Firing;
use Bga\Games\SeasOfHavoc\ScoringAndStats;

// State ids (state machine itself is defined by the classes in modules/php/States/).
if (!defined("STATE_END_GAME")) {
    // ensure this block is only invoked once, since it is included multiple times
    define("STATE_ISLAND_TURN", 3);
    define("STATE_NEXT_PLAYER_ISLAND_PHASE", 4);
    define("STATE_CARD_PURCHASES", 5);
    define("STATE_CARD_PURCHASES_PRIVATE", 51);
    define("STATE_CARD_PURCHASES_COMPLETED_PRIVATE", 52);
    define("STATE_COMMIT_PURCHASES_PRIVATE", 53);
    define("STATE_SEA_PHASE_SETUP", 6);
    define("STATE_SEA_TURN", 7);
    define("STATE_NEXT_PLAYER_SEA_PHASE", 8);
    define("STATE_RESOLVE_COLLISION", 9);
    define("STATE_ISLAND_PHASE_SETUP", 10);
    define("STATE_SCRAP_CARD", 11);
    define("STATE_REBEL_DISCARD", 12);
    define("STATE_TREASURE_SEEKER_ADJUST", 13);
    define("STATE_RALLY_THE_FLAGS", 14);
    define("STATE_EXTORTION", 15);
    define("STATE_BARTER", 16);
    define("STATE_TIMELY_TRADING", 17);
    define("STATE_BOARDING_PARTY", 18);
    define("STATE_HUNT_THE_BOUNTY", 19);
    define("STATE_CAPTAIN_CARD", 20);
    define("STATE_CARD_FLAG", 21);
    define("STATE_SWIFT_HULL", 22);
    define("STATE_BOOTY_DISCARD", 23);
    define("STATE_POST_COLLISION_FIRE", 24);
    define("STATE_COLLISION_DISCARD", 25);
    define("STATE_FINAL_SCORING", 26);
    define("STATE_HUNT_THE_BOUNTY_EXTRA_PLAY", 27);
    define("STATE_CHAIN_SHOT_LOSS", 28);
    define("STATE_CHOOSE_HEADING", 29);
    define("STATE_DRAFT_CAPTAIN", 30);
    define("STATE_DRAFT_SHIP", 31);
    define("STATE_EXTRA_RATIONS", 32);
    define("STATE_NIMBLE_HULL_REPEAT", 33);
    define("STATE_END_GAME", 99);
}

class SeasOfHavoc extends Table
{
    // The game logic, grouped by theme in modules/php/.
    use Resources, Decks, BootyAndShipwrecks, ShipUpgradeRules, CaptainAbilities, IslandPhase, CardPlay, Firing, ScoringAndStats, ZombieMoves;

    /** Table option (gameoptions.jsonc): 1 = off, 2 = 2 Ship Variant. */
    private const OPTION_TWO_SHIPS = 100;
    /** Table option: how captains and ships are handed out. 1 = at random. */
    private const OPTION_CAPTAINS_AND_SHIPS = 101;
    /** extra_rations_offered values. */
    private const EXTRA_RATIONS_NOT_OFFERED = 0;
    private const EXTRA_RATIONS_OFFERED_TURN_END = 1;
    private const EXTRA_RATIONS_OFFERED_PHASE_END = 2;
    private const ASSIGN_FIRST_GAME_PAIRS = 2;
    private const ASSIGN_DRAFT = 3;
    /** Table option (First Mates): 1 = standard, 2 = Extended Game, 3 = Epic Game. */
    private const OPTION_GAME_LENGTH = 102;

    /** The rulebook's ship and captain pairings for players' first games. */
    const FIRST_GAME_PAIRS = [
        ["Xebec", "corsair"],
        ["Galleon", "treasure_seeker"],
        ["Sloop of War", "rebel"],
        ["Ship-of-the-Line", "admiral"],
        ["War Junk", "pirate_queen"],
        ["Brig", "merchant"],
    ];

    /** Captain and ship stats store 1-based indexes into these (stats.jsonc value_labels match). */
    const STAT_CAPTAINS = ["pirate_queen", "rebel", "admiral", "merchant", "corsair", "treasure_seeker"];
    const STAT_SHIPS = ["Xebec", "Ship-of-the-Line", "Galleon", "Sloop of War", "War Junk", "Brig"];

    /** Where infamy comes from, each with its own player stat (infamy_from_<source>). */
    const INFAMY_SOURCES = ["shots", "rams", "cards", "upgrades", "captain"];

    private const RESOURCE_CHOICE_CONTEXTS = [
        "capitol",
        "bank",
        "green_flag",
        "corsair_occupied_capitol",
        "corsair_occupied_bank",
        "corsair_occupied_green_flag",
    ];

    // Decision values pass through BGA's alphanumeric JsonParam validation.
    public const NIMBLE_HULL_CHOICE = "nimble hull maneuver twice";

    private const EXTORTION_FLAG_BITS = ["green" => 1, "red" => 2, "tan" => 4, "blue" => 8];

    private SeaBoard $seaboard;
    private $cards;
    private array $playable_cards;
    private array $resource_types;
    private array $token_names;
    private array $non_playable_cards;
    private array $booty_tokens = [];
    private static ?array $material = null;

    function __construct()
    {
        // Your global variables labels:
        //  Here, you can assign labels to global variables you are using for this game.
        //  You can use any number of global variables with IDs between 10 and 99.
        // Note: afterwards, you can get/set the global variables with getGameStateValue/setGameStateInitialValue/setGameStateValue
        parent::__construct();

        foreach (self::material() as $name => $value) {
            $this->$name = $value;
        }

        self::initGameStateLabels([
            "pending_trading_post_player" => 11,
            "pending_trading_post_slot" => 12,
            "corsair_occupied_placement_used" => 13,
            "pending_shipwreck_arg" => 16,
            "pending_shipwreck_x" => 17,
            "pending_shipwreck_y" => 18,
            "extortion_pending_flags" => 20,
            "hunt_the_bounty_target" => 21,
            "pending_captain_card" => 22,
            "island_scraps_remaining" => 23,
            "pending_card_flag_type" => 24,
            "pending_treasure_seeker_player" => 25,
            "pending_workshop_player" => 26,
            "pending_workshop_slot" => 27,
            "swift_hull_card_type" => 28,
            "booty_discard_return_state" => 29,
            "market_restocked" => 30,
            "pending_chain_shot_victims" => 31,
            "chain_shot_shooter" => 32,
            // 2 Ship Variant: which of the active player's ships the current card moves (1 or 2).
            "active_ship" => 33,
            // A skiff placement waiting on the player's resource choice (Capitol, Bank, green flag,
            // or the Corsair on one of those): RESOURCE_CHOICE_CONTEXTS index + 1, and slot number.
            "pending_resource_context" => 34,
            "pending_resource_slot" => 35,
            "last_sea_phase" => 36,
            // Where the Extra Rations prompt stands: EXTRA_RATIONS_OFFERED_* below.
            "extra_rations_offered" => 37,
            // 1 from a card being played until its whirlpool or gust has been resolved.
            "seafeatures_pending" => 38,
            // Counts island and sea phases started, so debug play can stop at the end of one.
            "phase_number" => 39,
            // Nimble Hull collided on its first maneuver: the card type to resolve again, else 0.
            "nimble_hull_repeat_card_type" => 40,
        ]);

        $this->cards = $this->deckFactory->createDeck("card");
        $this->cards->autoreshuffle = true;
        // Every notification carries each player's hand size for the panel counters, rather than every
        // place a card enters or leaves a hand notifying it separately.
        // Two COUNT queries and a query per player on every notification; send only on card moves if that ever matters.
        $this->bga->notify->addDecorator(function (string $message, array $args): array {
            $args["hand_counts"] = $this->cards->countCardsByLocationArgs("hand");
            // Every location's size and each discard's top card, for the other players' piles.
            $args["location_counts"] = $this->cards->countCardsInLocations();
            $args["discard_tops"] = $this->discardTops();
            return $args;
        });

        $this->seaboard = new SeaBoard("SeasOfHavoc::DBQuery", $this);
    }

    /**
     * material.inc.php, run once per process and kept: its arrays never change, and building them
     * (enum values, translations) for every new game object was a large share of simulated moves.
     * Each game object gets the same arrays; PHP copies one only if that object writes to it.
     */
    private static function material(): array
    {
        if (self::$material === null) {
            // The file assigns $this->...; a bare object takes them.
            $material = new #[\AllowDynamicProperties] class {
                public function load(): void
                {
                    require __DIR__ . "/modules/material.inc.php";
                }
            };
            $material->load();
            foreach (array_keys($material->playable_cards) as $t) {
                $material->playable_cards[$t]["card_type"] = $t;
            }
            self::$material = get_object_vars($material);
        }
        return self::$material;
    }

    /*
        setupNewGame:
        
        This method is called only once, when a new game is launched.
        In this method, you must setup the game according to the game rules, so that
        the game is ready to be played.
    */
    /**
     * "All players receive 1 of each resource plus additional resources based on play order."
     * Play order runs clockwise (seat order) from $first_seat, the first player token's holder.
     */
    /** A seat's place in the first round's turn order: 1 for the first player. */
    static function playOrder(int $seat, int $first_seat, int $player_count): int
    {
        return (($seat - $first_seat + $player_count) % $player_count) + 1;
    }

    static function startingResources(int $seat, int $first_seat, int $player_count): array
    {
        $resources = ["sail" => 1, "cannonball" => 1, "doubloon" => 1, "skiff" => 3];
        $bonus = [
            1 => [],
            2 => ["sail" => 1],
            3 => ["cannonball" => 1],
            4 => ["sail" => 1, "cannonball" => 1],
            5 => ["cannonball" => 1, "doubloon" => 1],
        ];
        $play_order = self::playOrder($seat, $first_seat, $player_count);
        if (!isset($bonus[$play_order])) {
            throw new \Bga\GameFramework\SystemException("No starting resources for play order $play_order");
        }
        foreach ($bonus[$play_order] as $resource => $amount) {
            $resources[$resource] += $amount;
        }
        return $resources;
    }

    protected function setupNewGame($players, $options = [])
    {
        // Set the colors of the players with HTML color code
        // The default below is red/green/blue/orange/brown
        // The number of colors defined here must correspond to the maximum number of players allowed for the gams
        $gameinfos = self::getGameinfos();
        $default_colors = $gameinfos["player_colors"];

        // Create players
        // Note: if you added some extra field on "player" table in the database (dbmodel.sql), you can initialize it there.
        $sql =
            "INSERT INTO player (player_id, player_color, player_canal, player_name, player_avatar, player_ship) VALUES ";
        $values = [];
        $this->mydump("default_colours", $default_colors);
        $this->mydump("players", $players);
        $assignment = $this->bga->tableOptions->get(self::OPTION_CAPTAINS_AND_SHIPS);
        $pairs = self::FIRST_GAME_PAIRS;
        shuffle($pairs);
        $pair_captains = [];

        $player_index = 0;
        foreach ($players as $player_id => $player) {
            $pair = $pairs[$player_index++];
            $pair_captains[$player_id] = $pair[1];
            $ship = $assignment === self::ASSIGN_FIRST_GAME_PAIRS ? $pair[0] : array_rand($default_colors);
            $color = $default_colors[$ship];
            unset($default_colors[$ship]);
            // Drafted ships are set on the pick, along with their colour: this one is a placeholder.
            $ship_value = $assignment === self::ASSIGN_DRAFT ? "NULL" : "'$ship'";
            $values[] =
                "('" .
                $player_id .
                "','$color','" .
                $player["player_canal"] .
                "','" .
                addslashes($player["player_name"]) .
                "','" .
                addslashes($player["player_avatar"]) .
                "',$ship_value" .
                ")";
        }
        $sql .= implode(",", $values);
        self::DbQuery($sql);
        //self::reattributeColorsBasedOnPreferences($players, $gameinfos['player_colors']);
        self::reloadPlayersBasicInfos();

        // Infamy is tracked by the framework's player_score counter.
        $this->bga->playerScore->initDb(array_map('intval', array_keys($players)));

        $this->bga->tableStats->init(
            ["rounds", "winning_captain", "winning_ship", "winning_captain_ship", "winner_infamy", "winning_margin"],
            0,
        );
        $this->bga->tableStats->init("two_ship_variant", $this->bga->tableOptions->get(self::OPTION_TWO_SHIPS) === 2);
        $this->bga->playerStats->init(
            array_merge(
                ["captain", "ship", "upgrades_activated", "cards_bought", "cards_scrapped", "shots_fired", "shots_missed",
                    "hits_broadside", "hits_raking", "rams", "rammed", "rock_collisions", "damage_received"],
                array_map(fn($source) => "infamy_from_$source", self::INFAMY_SOURCES),
                ["play_order"],
                $this->flagStatNames(),
            ),
            0,
        );
        // captain_N / ship_N are initialized once captains and ships are known (initFleetStats).

        /************ Start the game initialization *****/

        $sql = "INSERT INTO resource (player_id, resource_key, resource_count) VALUES ";
        $player_infos = $this->loadPlayersBasicInfos();

        // The first player is drawn at random; the starting bonuses go by play order from them.
        $player_ids = array_keys($player_infos);
        $random_first_player = $player_ids[array_rand($player_ids)];
        $first_seat = (int) $player_infos[$random_first_player]["player_no"];

        $values = [];
        foreach ($player_infos as $playerid => $player) {
            $this->bga->playerStats->set("play_order", self::playOrder((int) $player["player_no"], $first_seat, count($player_infos)), (int) $playerid);
            $player_resources = self::startingResources((int) $player["player_no"], $first_seat, count($player_infos));
            foreach ($player_resources as $resource_type => $resource_count) {
                $values[] = "('" . $playerid . "','$resource_type','" . $resource_count . "')";
            }
        }
        $sql .= implode(",", $values);
        self::DbQuery($sql);

        // Give the first player token to the player drawn above
        self::DbQuery(
            "INSERT INTO unique_tokens (player_id, token_key) VALUES ('$random_first_player', 'first_player_token')",
        );

        // Notify players who got the first player token
        $this->bga->notify->all(
            "tokenAcquired",
            clienttranslate('${player_name} starts the game with the ${token_name}'),
            [
                "player_name" => $this->getPlayerNameById($random_first_player),
                "token_name" => $this->token_names["first_player_token"],
                "i18n" => ["token_name"],
                "player_id" => $random_first_player,
                "token_key" => "first_player_token",
            ],
        );

        // Create other tokens without owners
        foreach (["green_flag", "tan_flag", "blue_flag", "red_flag"] as $token) {
            self::DbQuery("INSERT INTO unique_tokens (player_id, token_key) VALUES (NULL, '$token')");
        }

        $this->clearIslandSlots();

        $player_infos = $this->getPlayerInfo();
        uasort($player_infos, fn($a, $b) => ((int) $a["player_no"]) <=> ((int) $b["player_no"]));

        // Place seafeatures on the board based on player count
        $num_players = count($player_infos);
        $num_rocks = $num_players <= 3 ? 3 : 2;
        $num_gusts = $num_players <= 3 ? 2 : 3;
        $num_whirlpools = 1;
        $num_shipwrecks = 2;

        // Pick a random heading for all gusts (they all face the same direction)
        $all_headings = [Heading::NORTH, Heading::EAST, Heading::SOUTH, Heading::WEST];
        $gust_heading = $all_headings[array_rand($all_headings)];

        // Place rocks
        for ($i = 0; $i < $num_rocks; $i++) {
            $position = $this->findEmptyBoardPosition([
                "player_ship",
                "rock",
                "gust",
                "whirlpool",
                "shipwreck",
                "sea_monster_part",
            ]);
            $this->seaboard->placeObject($position["x"], $position["y"], [
                "type" => "rock",
                "arg" => strval($i),
                "heading" => Heading::NO_HEADING,
            ]);
        }

        // Place gusts (all with the same random heading)
        for ($i = 0; $i < $num_gusts; $i++) {
            $position = $this->findEmptyBoardPosition([
                "player_ship",
                "rock",
                "gust",
                "whirlpool",
                "shipwreck",
                "sea_monster_part",
            ]);
            $this->seaboard->placeObject($position["x"], $position["y"], [
                "type" => "gust",
                "arg" => strval($i),
                "heading" => $gust_heading,
            ]);
        }

        // Place whirlpools
        for ($i = 0; $i < $num_whirlpools; $i++) {
            $position = $this->findEmptyBoardPosition([
                "player_ship",
                "rock",
                "gust",
                "whirlpool",
                "shipwreck",
                "sea_monster_part",
            ]);
            $this->seaboard->placeObject($position["x"], $position["y"], [
                "type" => "whirlpool",
                "arg" => strval($i),
                "heading" => Heading::NO_HEADING,
            ]);
        }

        // Place shipwrecks
        for ($i = 0; $i < $num_shipwrecks; $i++) {
            $position = $this->findEmptyBoardPosition($this->shipwreckPlacementBlockingTypes());
            $this->placeShipwreck(strval($i), $position["x"], $position["y"]);
        }

        // Create and shuffle the booty token deck
        $booty_deck = [];
        foreach ($this->booty_tokens as $token) {
            $booty_deck[] = [
                "type" => "booty",
                "type_arg" => $token["image_id"],
                "nbr" => 1,
            ];
        }
        $this->cards->createCards($booty_deck, "booty_deck");
        $this->cards->shuffle("booty_deck");

        $captain_keys = self::STAT_CAPTAINS;
        shuffle($captain_keys);
        // Drafted captains and ships are set up once the draft ends (finishDraft).
        if ($assignment !== self::ASSIGN_DRAFT) {
            foreach (array_keys($player_infos) as $playerid) {
                if ($assignment === self::ASSIGN_FIRST_GAME_PAIRS) {
                    $captain_key = $pair_captains[$playerid];
                } else {
                    $captain_key = array_pop($captain_keys);
                }
                $this->assignCaptainToPlayer($playerid, $captain_key);
                $this->setupPlayerFleet((string) $playerid);
            }
            $this->initFleetStats();
        }

        $market_deck = [];
        foreach (array_filter($this->playable_cards, fn($x) => $x["category"] == "market_card") as $market_card) {
            $market_deck[] = [
                "type" => $market_card["card_type"],
                "type_arg" => 0,
                "nbr" => $market_card["count"],
            ];
        }
        $this->cards->createCards($market_deck, "market_deck");
        $this->cards->shuffle("market_deck");
        $this->refillMarket();

        $damage_card = array_filter($this->playable_cards, fn($x) => $x["category"] == "damage")[0];
        $this->cards->createCards(
            [
                [
                    "type" => $damage_card["card_type"],
                    "type_arg" => 0,
                    "nbr" => $this->calculateNumDamageCards(),
                ],
            ],
            "damage_deck",
        );

        /************ End of the game initialization *****/
        $this->gamestate->changeActivePlayer($random_first_player);

        return $assignment === self::ASSIGN_DRAFT ? STATE_DRAFT_CAPTAIN : STATE_CHOOSE_HEADING;
    }

    /**
     * Puts the player's ship(s) on the board and gives them what their captain and ship bring:
     * upgrades, starting deck and starting hand (dealt before players choose their ship headings).
     */
    function setupPlayerFleet(string $player_id): void
    {
        $ship_name = self::getUniqueValueFromDB("SELECT player_ship FROM player WHERE player_id = $player_id");
        $captain_key = $this->getPlayerCaptain($player_id);
        if ($ship_name === null || $captain_key === null) {
            throw new \Bga\GameFramework\SystemException("Player $player_id has no ship or captain to set up");
        }
        // 2 Ship Variant: each player also sails a second ship, of a type nobody else has. "No cards
        // or upgrades from the 2nd ship are used", so it only needs its name, for its sprite.
        if ($this->bga->tableOptions->get(self::OPTION_TWO_SHIPS) === 2) {
            $taken = self::getObjectListFromDB("SELECT player_ship FROM player UNION SELECT player_ship2 FROM player", true);
            $free = array_values(array_diff(self::STAT_SHIPS, $taken));
            $ship2 = $free[array_rand($free)];
            self::DbQuery("UPDATE player SET player_ship2 = '$ship2' WHERE player_id = $player_id");
        }

        // Ships CAN start on gusts and whirlpools. Each player points their ship(s) in the Choose
        // Heading state, in player order.
        $ship_args = $this->hasSecondShip($player_id) ? [$player_id, self::secondShipArg($player_id)] : [$player_id];
        foreach ($ship_args as $arg) {
            $position = $this->findEmptyBoardPosition(["player_ship", "rock", "shipwreck", "sea_monster_part"]);
            $this->seaboard->placeObject($position["x"], $position["y"], [
                "type" => "player_ship",
                "arg" => $arg,
                "heading" => Heading::NO_HEADING,
            ]);
        }

        $this->bga->playerStats->set("captain", $this->captainStatValue($captain_key), (int) $player_id);
        $this->bga->playerStats->set("ship", $this->shipStatValue($ship_name), (int) $player_id);
        $this->assignShipUpgradesToPlayer($player_id, $ship_name);

        // Starting deck: the ship's starting cards plus the captain's two cards.
        $start_deck = [];
        foreach ($this->playable_cards as $card) {
            if (($card["category"] === "starting_card" && $card["ship_name"] === $ship_name)
                || ($card["category"] === "captain" && $card["captain_key"] === $captain_key)) {
                $start_deck[] = ["type" => $card["card_type"], "type_arg" => 0, "nbr" => $card["count"]];
            }
        }
        $this->cards->createCards($start_deck, $this->playerDeckName($player_id));
        $this->cards->shuffle($this->playerDeckName($player_id));
        $this->drawCards($player_id, 4);
    }

    protected function draftedCaptains(): array
    {
        return self::getObjectListFromDB("SELECT captain_key FROM player_captain", true);
    }

    protected function draftedShips(): array
    {
        return self::getObjectListFromDB("SELECT player_ship FROM player WHERE player_ship IS NOT NULL", true);
    }

    /** Each ship has its own colour, which becomes the player's colour. */
    protected function setDraftedShip(int $player_id, string $ship): void
    {
        $color = $this->getGameinfos()["player_colors"][$ship];
        self::DbQuery("UPDATE player SET player_ship = '$ship', player_color = '$color' WHERE player_id = $player_id");
    }

    /** Snake draft, first half: captains still to be picked. */
    function argDraftCaptain(): array
    {
        return ["captains" => array_values(array_diff(self::STAT_CAPTAINS, $this->draftedCaptains()))];
    }

    /** Captains are picked in player order from the first player; then the last to pick a captain picks the first ship. */
    function actDraftCaptain(string $captain): int
    {
        $player_id = (int) $this->getActivePlayerId();
        if (!in_array($captain, $this->argDraftCaptain()["captains"], true)) {
            throw new \Bga\GameFramework\SystemException("Captain not available to draft: $captain");
        }
        $this->assignCaptainToPlayer($player_id, $captain);
        $this->bga->notify->all("captainDrafted", clienttranslate('${player_name} picks the ${captain_name}'), [
            "player_id" => $player_id,
            "player_name" => $this->getPlayerNameById($player_id),
            "captain" => $captain,
            "captain_name" => $this->non_playable_cards[$captain]["name"],
            "i18n" => ["captain_name"],
        ]);
        if (count($this->draftedCaptains()) === $this->getPlayersNumber()) {
            $this->giveExtraTime($player_id);
            return STATE_DRAFT_SHIP;
        }
        $this->giveExtraTime((int) $this->activeNextPlayer());
        return STATE_DRAFT_CAPTAIN;
    }

    /** Snake draft, second half: ships still to be picked. */
    function argDraftShip(): array
    {
        return ["ships" => array_values(array_diff(self::STAT_SHIPS, $this->draftedShips()))];
    }

    function actDraftShip(string $ship): int
    {
        $player_id = (int) $this->getActivePlayerId();
        if (!in_array($ship, $this->argDraftShip()["ships"], true)) {
            throw new \Bga\GameFramework\SystemException("Ship not available to draft: $ship");
        }
        $this->setDraftedShip($player_id, $ship);
        $this->bga->notify->all("log", clienttranslate('${player_name} picks the ${ship_name}'), [
            "player_id" => $player_id,
            "player_name" => $this->getPlayerNameById($player_id),
            "ship_name" => $ship,
            "i18n" => ["ship_name"],
        ]);
        if (count($this->draftedShips()) < $this->getPlayersNumber()) {
            $this->activePrevPlayer();
            $this->giveExtraTime((int) $this->getActivePlayerId());
            return STATE_DRAFT_SHIP;
        }
        return $this->finishDraft();
    }

    /**
     * captain_N / ship_N flags exist only for the captains and ships at this table (the rest show
     * "-"): 0 for every player, 1 for the one who has it.
     */
    function initFleetStats(): void
    {
        $fleets = [];
        foreach (self::getCollectionFromDB("SELECT player_id, player_ship FROM player", true) as $player_id => $ship_name) {
            $fleets[$player_id] = [
                "captain_" . $this->captainStatValue($this->getPlayerCaptain($player_id)),
                "ship_" . $this->shipStatValue($ship_name),
            ];
        }
        $this->bga->playerStats->init(array_values(array_unique(array_merge(...array_values($fleets)))), 0);
        foreach ($fleets as $player_id => $stats) {
            foreach ($stats as $stat) {
                $this->bga->playerStats->set($stat, 1, (int) $player_id);
            }
        }
    }

    /** Everyone has a captain and a ship: set up their fleets and move on to pointing the ships. */
    function finishDraft(): int
    {
        $this->reloadPlayersBasicInfos();
        $player_infos = $this->getPlayerInfo();
        uasort($player_infos, fn($a, $b) => ((int) $a["player_no"]) <=> ((int) $b["player_no"]));
        foreach (array_keys($player_infos) as $player_id) {
            $this->setupPlayerFleet((string) $player_id);
        }
        $this->initFleetStats();
        // Colours, ships, decks and hands all changed: clients reload to pick them up.
        $this->bga->notify->all("draftComplete", "", []);
        $this->gamestate->changeActivePlayer($this->getFirstPlayerTokenOwner());
        return STATE_CHOOSE_HEADING;
    }

    function findEmptyBoardPosition(array $collision_types)
    {
        // Try to find a position on the board that doesn't contain any of the collision types
        // Maximum attempts to avoid infinite loop
        $max_attempts = 100;
        $attempts = 0;

        while ($attempts < $max_attempts) {
            $x = rand(0, SeaBoard::WIDTH - 1);
            $y = rand(0, SeaBoard::HEIGHT - 1);

            // Check if this position has any objects of the collision types
            $colliding_objects = $this->seaboard->getObjectsOfTypes($x, $y, $collision_types);
            if (empty($colliding_objects)) {
                return ["x" => $x, "y" => $y];
            }

            $attempts++;
        }

        // If we couldn't find a random empty spot, search systematically
        for ($x = 0; $x < SeaBoard::WIDTH; $x++) {
            for ($y = 0; $y < SeaBoard::HEIGHT; $y++) {
                $colliding_objects = $this->seaboard->getObjectsOfTypes($x, $y, $collision_types);
                if (empty($colliding_objects)) {
                    return ["x" => $x, "y" => $y];
                }
            }
        }

        // Should never happen unless the board is completely full
        throw new \Bga\GameFramework\SystemException(
            "Could not find an empty position on the board that doesn't collide with: " .
                implode(", ", $collision_types),
        );
    }

    /** The player's next ship still without a heading, or null once all of theirs have one. */
    function unorientedShip(int $player_id): ?array
    {
        foreach ([(string) $player_id, self::secondShipArg($player_id)] as $arg) {
            $ship = $this->seaboard->findObject("player_ship", $arg);
            if ($ship !== null && $ship["object"]["heading"] === Heading::NO_HEADING) {
                return ["arg" => $arg, "x" => $ship["x"], "y" => $ship["y"]];
            }
        }
        return null;
    }

    function argChooseHeading(): array
    {
        return ["ship" => $this->unorientedShip((int) $this->getActivePlayerId())];
    }

    function actChooseHeading(int $heading): mixed
    {
        $player_id = (int) $this->getActivePlayerId();
        $ship = $this->unorientedShip($player_id);
        $heading = Heading::from($heading);
        if ($ship === null || $heading === Heading::NO_HEADING) {
            throw new \Bga\GameFramework\SystemException("Invalid heading choice: " . $heading->toString());
        }
        $this->seaboard->removeObject($ship["x"], $ship["y"], "player_ship", $ship["arg"]);
        $this->seaboard->placeObject($ship["x"], $ship["y"], [
            "type" => "player_ship",
            "arg" => $ship["arg"],
            "heading" => $heading,
        ]);
        $this->bga->notify->all("shipOriented", clienttranslate('${player_name} chooses a direction for their ship'), [
            "player_id" => $player_id,
            "player_name" => $this->getPlayerNameById($player_id),
            "ship_arg" => $ship["arg"],
            "heading" => $heading->value,
        ]);
        if ($this->unorientedShip($player_id) !== null) {
            return STATE_CHOOSE_HEADING;
        }
        $next = (int) $this->activeNextPlayer();
        if ($this->unorientedShip($next) === null) {
            return STATE_ISLAND_PHASE_SETUP;
        }
        $this->giveExtraTime($next);
        return STATE_CHOOSE_HEADING;
    }

    function findSafeHeadingAtPosition(int $x, int $y, array $avoid_types)
    {
        // Get all possible headings
        $all_headings = [Heading::NORTH, Heading::EAST, Heading::SOUTH, Heading::WEST];
        shuffle($all_headings);

        // Try each heading and see if it faces an object to avoid
        foreach ($all_headings as $heading) {
            // Check what's in front of this position with this heading
            $forward_pos = $this->seaboard->getForwardPosition($x, $y, $heading);
            $objects_ahead = $this->seaboard->getObjectsOfTypes($forward_pos["x"], $forward_pos["y"], $avoid_types);

            if (empty($objects_ahead)) {
                // This heading is safe
                return $heading;
            }
        }

        // If no heading is safe, return a random one anyway
        // (this might happen on a very crowded board)
        return $all_headings[0];
    }

    function stIslandPhaseSetup()
    {
        $this->mytrace("stIslandPhaseSetup");
        $this->bga->tableStats->inc("rounds", 1);
        $this->setGameStateValue("phase_number", $this->getGameStateValue("phase_number") + 1);
        $this->applyPirateQueenIslandPhaseStartAbilities();

        $rebel_id = $this->applyRebelIslandPhaseStartDraw();

        // Clear any leftover extra turns from previous phases
        $this->clearExtraTurns("island");
        $this->clearUpgradeUses(["brig_extra_rations"]);

        // Set the first player token holder as the active player for the island phase
        $first_player_token_owner = $this->getFirstPlayerTokenOwner();
        if ($first_player_token_owner === null) {
            throw new \Bga\GameFramework\SystemException("No player has the first player token - this should never happen");
        }

        if ($rebel_id !== null) {
            $this->mytrace("Rebel player ($rebel_id) must discard before island phase begins");
            $this->gamestate->changeActivePlayer($rebel_id);
            $this->giveExtraTime((int) $rebel_id);
            return "rebelDiscard";
        }

        $this->mytrace(
            "Setting first player token owner ($first_player_token_owner) as active player for island phase",
        );
        $this->gamestate->changeActivePlayer($first_player_token_owner);
        $this->giveExtraTime((int) $first_player_token_owner);

        return "islandTurn";
    }

    function stNextPlayerIslandPhase()
    {
        $this->mytrace("stNextPlayerIslandPhase");

        $overflow = $this->bootyOverflowState(STATE_NEXT_PLAYER_ISLAND_PHASE);
        if ($overflow !== null) {
            return $overflow;
        }

        $current_player = $this->getActivePlayerId();

        // Extra Rations is offered at the end of each of its owner's turns and once more when the
        // phase ends, before purchases.
        $offered = (int) $this->getGameStateValue("extra_rations_offered");
        if ($offered === self::EXTRA_RATIONS_OFFERED_PHASE_END) {
            return $this->endIslandPhase();
        }
        if ($offered === self::EXTRA_RATIONS_NOT_OFFERED && $this->canUseExtraRations($current_player)) {
            $this->setGameStateValue("extra_rations_offered", self::EXTRA_RATIONS_OFFERED_TURN_END);
            return STATE_EXTRA_RATIONS;
        }
        $this->setGameStateValue("extra_rations_offered", self::EXTRA_RATIONS_NOT_OFFERED);

        $resources = $this->getGameResourcesHierarchical();
        $this->mydump("fetched resources:", $resources);

        // Check if current player has an extra turn
        if ($this->hasExtraTurn($current_player, "island")) {
            $this->mytrace("Current player $current_player has an extra turn");
            $this->consumeExtraTurn($current_player, "island");

            // Check if current player still has skiffs
            $current_player_skiffs = $resources[$current_player]["skiff"] ?? 0;
            if ($current_player_skiffs > 0) {
                $this->mytrace("Current player has skiffs, giving extra turn");
                $this->giveExtraTime($current_player);
                return "nextPlayer";
            } else {
                $this->mytrace("Current player has no skiffs, skipping extra turn");
            }
        }

        // Find next player with skiffs
        $starting_player = $current_player;
        $active_player = $this->activeNextPlayer();

        while (($resources[$active_player]["skiff"] ?? 0) == 0) {
            // Prevent infinite loop if we've gone through all players
            if ($active_player == $starting_player) {
                $this->mytrace("All players checked, no one has skiffs");
                // Offer Extra Rations one last time, unless its owner was just offered it at the
                // end of the turn that ended the phase.
                foreach (array_keys($this->loadPlayersBasicInfos()) as $player_id) {
                    if ($this->canUseExtraRations($player_id) && !($offered && $player_id == $current_player)) {
                        $this->setGameStateValue("extra_rations_offered", self::EXTRA_RATIONS_OFFERED_PHASE_END);
                        $this->gamestate->changeActivePlayer($player_id);
                        $this->giveExtraTime((int) $player_id);
                        return STATE_EXTRA_RATIONS;
                    }
                }
                return $this->endIslandPhase();
            }

            $this->mytrace("Player $active_player has no skiffs, skipping");
            $active_player = $this->activeNextPlayer();
        }

        $this->mytrace("Next player with skiffs: $active_player");
        $this->giveExtraTime($active_player);
        return "nextPlayer";
    }

    private function endIslandPhase(): string
    {
        $this->setGameStateValue("extra_rations_offered", self::EXTRA_RATIONS_NOT_OFFERED);
        $this->clearExtraTurns("island");
        return "islandPhaseDone";
    }

    function stCardPurchases()
    {
        // Clear any pending purchases from previous round
        self::DbQuery("DELETE FROM pending_purchases");

        // Nobody else has anything to decide here, so only the claimants are made active. With no
        // claimants at all the phase passes straight through.
        $claimants = $this->getMarketClaimants();
        if (empty($claimants)) {
            $this->gamestate->setPlayersMultiactive([], "cardPurchasesDone", true);
            return;
        }
        $this->gamestate->setPlayersMultiactive($claimants, "cardPurchasesDone", true);
        foreach ($claimants as $claimant) {
            $this->giveExtraTime((int) $claimant);
        }

        // Initialize the claimants to the "making purchases" private state
        $this->gamestate->initializePrivateStateForAllActivePlayers();
    }

    function stCommitPurchases(): string
    {
        // All players have completed purchases - commit them now
        $this->commitAllPurchases();
        return "";
    }

    function stSeaPhaseSetup()
    {
        $this->mytrace("stSeaPhaseSetup");
        $this->setGameStateValue("phase_number", $this->getGameStateValue("phase_number") + 1);
        // For game progression: the phase ends when the hands are played out.
        $this->bga->globals->set("sea_phase_hand_cards", $this->cards->countCardInLocation("hand"));

        // Set the first player token holder as the active player for the sea phase
        $first_player_token_owner = $this->getFirstPlayerTokenOwner();
        if ($first_player_token_owner === null) {
            throw new \Bga\GameFramework\SystemException("No player has the first player token - this should never happen");
        }

        $this->mytrace("Setting first player token owner ($first_player_token_owner) as active player for sea phase");
        $this->gamestate->changeActivePlayer($first_player_token_owner);
        $this->giveExtraTime((int) $first_player_token_owner);

        $this->setGameStateValue("hunt_the_bounty_target", 0);
        $this->clearUpgradeUses(["sloop_of_war_nimble_hull"]);
        foreach (array_keys($this->getPlayerInfo()) as $player_id) {
            if ($this->hasShipUpgrade($player_id, "sloop_of_war_nimble_hull")) {
                $this->bga->notify->player((int) $player_id, "playableCardsUpdated", "", [
                    "playable_cards" => $this->upgradedPlayableCards($player_id),
                ]);
            }
        }

        // A first player who scrapped their whole hand in the Island Phase has no turns: the next
        // player with cards starts, as stNextPlayerSeaPhase skips anyone with an empty hand.
        return $this->cards->countCardInLocation("hand", $first_player_token_owner) > 0 ? "" : STATE_NEXT_PLAYER_SEA_PHASE;
    }

    function stNextPlayerSeaPhase(): mixed
    {
        $overflow = $this->bootyOverflowState(STATE_NEXT_PLAYER_SEA_PHASE);
        if ($overflow !== null) {
            return $overflow;
        }
        $chain_shot = $this->nextChainShotLossState();
        if ($chain_shot !== null) {
            return $chain_shot;
        }
        // Nimble Hull's first maneuver collided: with the collision resolved, the card goes again.
        if ((int) $this->getGameStateValue("nimble_hull_repeat_card_type") !== 0) {
            return STATE_NIMBLE_HULL_REPEAT;
        }
        // The flag action is part of the card, so it resolves before whirlpools and gusts. Blue's
        // "take another turn" only queues the turn; it is taken below.
        $type = (int) $this->getGameStateValue("pending_card_flag_type");
        if ($type !== 0) {
            $flag = $this->playable_cards[$type]["flag"];
            if ($this->getTokenOwner($flag . "_flag") == $this->getActivePlayerId()
                && ($flag !== "blue" || $this->cards->countCardInLocation("hand", $this->getActivePlayerId()) > 0)) {
                return STATE_CARD_FLAG;
            }
            $this->setGameStateValue("pending_card_flag_type", 0);
        }
        $collision = $this->resolvePendingSeafeatures();
        if ($collision !== null) {
            return $collision;
        }
        // A gust can salvage a shipwreck or overflow booty too, so these come after it.
        $overflow = $this->bootyOverflowState(STATE_NEXT_PLAYER_SEA_PHASE);
        if ($overflow !== null) {
            return $overflow;
        }
        // The card, its sea features and any collisions have played out: salvaged shipwrecks go
        // back on the board now, before any extra card play.
        if ($this->tryBeginTreasureSeekerShipwreckAdjust($this->placeSalvagedShipwrecks())) {
            return $this->startTreasureSeekerAdjust();
        }
        // Extortion's or a card's Blue Sailor's Flag: another sea turn if there is a card left to play.
        if ($this->hasExtraTurn($this->getActivePlayerId(), "sea")) {
            $this->consumeExtraTurn($this->getActivePlayerId(), "sea");
            if ($this->cards->countCardInLocation("hand", $this->getActivePlayerId()) > 0) {
                return STATE_SEA_TURN;
            }
        }
        // Hunt the Bounty: "You may play another card immediately."
        if ($this->hasExtraTurn($this->getActivePlayerId(), "hunt_the_bounty")) {
            $this->consumeExtraTurn($this->getActivePlayerId(), "hunt_the_bounty");
            if ($this->cards->countCardInLocation("hand", $this->getActivePlayerId()) > 0) {
                return STATE_HUNT_THE_BOUNTY_EXTRA_PLAY;
            }
        }
        // Xebec Swift Hull: after a sailing card (and its flag action) resolves, the player may
        // pay 1 sail to play another card immediately.
        if ($this->canUseSwiftHull($this->getActivePlayerId())) {
            return STATE_SWIFT_HULL;
        }
        $this->setGameStateValue("swift_hull_card_type", 0);
        $current_player = $this->getActivePlayerId();
        $active_player = $this->activeNextPlayer();
        $num_cards = $this->cards->countCardInLocation("hand", $active_player);
        $this->mytrace("$active_player num cards in hand: $num_cards");
        while ($num_cards == 0) {
            $active_player = $this->activeNextPlayer();
            $num_cards = $this->cards->countCardInLocation("hand", $active_player);
            $this->mytrace("$active_player num cards in hand: $num_cards");
            if ($active_player == $current_player) {
                $this->mytrace("$active_player is current player");
                break;
            }
        }
        $this->mytrace("final num cards: $num_cards");
        if ($num_cards == 0) {
            if ($this->isLastSeaPhase()) {
                return STATE_FINAL_SCORING;
            }
            // Sea Phase cleanup: everyone draws a new hand of 4 for the next Island Phase.
            // Those hands no longer count against the Sea Phase in game progression.
            $this->bga->globals->set("sea_phase_hand_cards", 0);
            foreach (array_keys($this->getPlayerInfo()) as $player_id) {
                $this->drawCards((string) $player_id, 4);
            }
            return "seaPhaseDone";
        }
        $this->giveExtraTime($active_player);
        return "nextPlayer";
    }

    /**
     * Standard: "The game ends at the end of a Sea Phase when the Damage deck is empty."
     * Extended/Epic (First Mates): "The game ends at the end of the Sea Phase during which a player
     * reached the Infamy target." Only track infamy counts: card and upgrade infamy is added at
     * final scoring, so the score is the track until then.
     */
    function isLastSeaPhase(): bool
    {
        if ($this->getGameStateValue("last_sea_phase")) {
            return true;
        }
        $target = $this->infamyTarget();
        if ($target === null) {
            return $this->cards->countCardInLocation("damage_deck") == 0;
        }
        return $this->bga->playerScore->getMax() >= $target;
    }

    function announceLastSeaPhase(): void
    {
        if (!$this->getGameStateValue("last_sea_phase") && $this->isLastSeaPhase()) {
            // Once triggered, spending infamy cannot undo the final phase.
            $this->setGameStateValue("last_sea_phase", 1);
            $this->bga->notify->all("lastSeaPhase", clienttranslate('Last Sea Phase: the game ends after this phase.'), []);
        }
    }

    /** The infamy track target for the Extended/Epic Game, or null for the standard game. */
    function infamyTarget(): ?int
    {
        return match ($this->bga->tableOptions->get(self::OPTION_GAME_LENGTH)) {
            null, 1 => null, // null: a table created before the option existed
            2 => 45,
            3 => 60,
        };
    }

    /*
        getAllDatas: 
        
        Gather all informations about current game situation (visible by the current player).
        
        The method is called each time the game interface is displayed to a player, ie:
        _ when the game starts
        _ when a player refreshes the game page (F5)
    */
    public function getAllDatas()
    {
        $result = [];

        $current_player_id = self::getCurrentPlayerId(); // !! We must only return informations visible by this player !!

        // Get information about players
        // Note: you can retrieve some extra field you added for "player" table in "dbmodel.sql" if you need it.
        $sql = "SELECT player_id id, player_score score FROM player ";
        $result["players"] = self::getCollectionFromDb($sql);

        $result["resources"] = $this->getGameResources();
        $result["endScores"] = $this->gamestate->getCurrentMainStateId() === STATE_END_GAME ? $this->getEndScores() : null;
        $result["last_sea_phase"] = $this->gamestate->getCurrentMainStateId() !== STATE_END_GAME && $this->isLastSeaPhase();

        // Get pending purchases for current player ONLY
        // Pending purchases are private per-player and not visible to other players until all players commit
        $pending_purchases = self::getObjectListFromDB(
            "SELECT card_id FROM pending_purchases WHERE player_id = '$current_player_id'",
        );
        $pending_card_ids = array_column($pending_purchases, "card_id");

        // Check if current player has completed purchases (has any pending purchases)
        $result["player_has_completed_purchases"] = !empty($pending_card_ids);

        // Send pending purchases separately - frontend will handle filtering
        // This is only sent to the current player, not to other players
        $result["pending_purchases"] = $pending_card_ids;

        // Send full island slots - frontend will filter based on pending_purchases
        $result["islandslots"] = $this->getIslandSlots();
        $result["unique_tokens"] = $this->getUniqueTokens();
        $result["booty_tokens"] = $this->getBootyTokensForPlayer($current_player_id);
        $result["players_with_booty"] = $this->getPlayersWithBooty();
        // Resources each booty token provides (type_arg => resources), for "use booty" UI and choice resolution
        $result["booty_token_resources"] = [];
        foreach ($this->booty_tokens as $cfg) {
            $result["booty_token_resources"][$cfg["image_id"]] = $cfg["resources"] ?? [];
        }
        $pending_workshop = $this->getPendingWorkshopSelection();
        $result["pending_workshop_slot"] = null;
        if ($pending_workshop !== null && (int) $pending_workshop["player_id"] === (int) $current_player_id) {
            $result["pending_workshop_slot"] = $pending_workshop["slot_number"];
        }
        // Card actions are rewritten per player so the play dialog offers the shots and free
        // maneuvers their activated ship upgrades unlock.
        $result["playable_cards"] = $this->upgradedPlayableCards($current_player_id);

        // Send the full, unmodified market to all players
        // Frontend will filter out pending purchases for the current player
        // Market cards are returned in a consistent order (by location_arg), so frontend can use array position as slot number
        $result["market"] = $this->getMarketSlots();

        // Send player's actual hand - frontend will add pending purchases to hand display
        $result["hand"] = $this->cards->getPlayerHand($current_player_id);
        $result["hand_counts"] = $this->cards->countCardsByLocationArgs("hand");
        $result["location_counts"] = $this->cards->countCardsInLocations();
        $result["discard_tops"] = $this->discardTops();
        $result["discard"] = $this->normalizeCardLocations($this->getPlayerDiscard($current_player_id));
        $result["scrap"] = $this->cards->getCardsInLocation("scrap", null, "location_arg");
        $result["playerinfo"] = $this->getPlayerInfo();
        // Ships still to be pointed stay hidden until their owner's turn to choose a heading.
        $active_player_id = $this->getActivePlayerId();
        $result["seaboard"] = array_values(array_filter(
            $this->seaboard->getAllObjectsFlat(),
            fn($o) => $o["type"] !== "player_ship" || $o["heading"] !== Heading::NO_HEADING
                || explode("_", (string) $o["arg"])[0] == $active_player_id,
        ));
        $result["non_playable_cards"] = $this->non_playable_cards;

        $result["deck_size"] = $this->cards->countCardInLocation($this->playerDeckName($current_player_id));
        $result["damage_deck_size"] = $this->cards->countCardInLocation("damage_deck");
        $result["player_captain"] = $this->getPlayerCaptain($current_player_id);
        $result["corsair_occupied_placement_available"] = $this->canUseCorsairOccupiedPlacement($current_player_id);
        $result["corsair_occupied_slot_names"] = $this->corsairOccupiedPlacementSlotNames();
        $result["player_ship_upgrades"] = $this->getPlayerShipUpgrades($current_player_id);
        // Captains and upgrade states are public, shown in every player's panel.
        foreach (array_keys($result["players"]) as $player_id) {
            $result["players"][$player_id]["captain"] = $this->getPlayerCaptain($player_id);
            $result["players"][$player_id]["ship_upgrades"] = $this->getPlayerShipUpgrades($player_id);
        }

        return $result;
    }

    /*
        getGameProgression:
        
        Compute and return the current game progression.
        The number returned must be an integer beween 0 (=the game just started) and
        100 (= the game is finished or almost finished).
    
        This method is called each time we are in a game state with the "updateGameProgression" property set to true 
        (DraftCaptain, DraftShip, ChooseHeading and the next-player states)
    */
    function getGameProgression()
    {
        $target = $this->infamyTarget();
        $done = $target !== null
            ? $this->bga->playerScore->getMax() / $target
            : 1 - $this->cards->countCardInLocation("damage_deck") / $this->calculateNumDamageCards();
        $phase_number = $this->getGameStateValue("phase_number");
        $estimate = self::estimateProgression($done, $phase_number, $this->phaseProgress($phase_number), $this->getPlayersNumber());
        // The estimate can dip (a Sea Phase without hits, cards drawn mid-phase); the bar never does.
        $shown = $this->bga->globals->get("max_progression", 0);
        if ($estimate > $shown) {
            $this->bga->globals->set("max_progression", $estimate);
            return $estimate;
        }
        return $shown;
    }

    /** How far into the current phase (0 to 1): setup decisions made, skiffs placed, or Sea Phase cards played. */
    function phaseProgress(int $phase_number): float
    {
        if ($phase_number === 0) {
            $players = array_keys($this->getPlayerInfo());
            $made = 0;
            $decisions = 0;
            if ($this->bga->tableOptions->get(self::OPTION_CAPTAINS_AND_SHIPS) === self::ASSIGN_DRAFT) {
                $made += count($this->draftedCaptains()) + count($this->draftedShips());
                $decisions += 2 * count($players);
            }
            // Ships only reach the board once the draft is over.
            foreach ($players as $player_id) {
                foreach ([(string) $player_id, self::secondShipArg($player_id)] as $arg) {
                    $ship = $this->seaboard->findObject("player_ship", $arg);
                    $made += $ship !== null && $ship["object"]["heading"] !== Heading::NO_HEADING ? 1 : 0;
                }
            }
            $decisions += count($players) * ($this->bga->tableOptions->get(self::OPTION_TWO_SHIPS) === 2 ? 2 : 1);
            return $made / $decisions;
        }
        if ($phase_number % 2 === 1) {
            $skiffs_left = array_sum(array_map(fn($r) => $r["skiff"] ?? 0, $this->getGameResourcesHierarchical()));
            return 1 - $skiffs_left / (3 * $this->getPlayersNumber());
        }
        // Tables already in a Sea Phase when this was deployed have no count: call it halfway.
        $hand_cards = $this->bga->globals->get("sea_phase_hand_cards");
        if ($hand_cards === null) {
            return 0.5;
        }
        // Cards drawn during the phase can push the hands above their starting size.
        return $hand_cards > 0 ? max(0.0, 1 - $this->cards->countCardInLocation("hand") / $hand_cards) : 1.0;
    }

    /**
     * Time played out of the time the game is expected to last, counting setup and each Island and
     * Sea Phase as one phase-length. The end condition ($done: share of the damage deck dealt or of
     * the infamy target reached) only moves in Sea Phases, and the game ends once the Sea Phase that
     * meets it is over; the Sea Phases still to come are projected from the pace so far, starting from a typical game length worth a few Sea Phases of evidence.
     */
    static function estimateProgression(float $done, int $phase_number, float $phase_progress, int $players): int
    {
        $done = max(0.0, min(1.0, $done));
        // phase_number: 0 during setup, 1 in the first Island Phase, 2 in the first Sea Phase, ...
        $elapsed = $phase_number + $phase_progress;
        $in_sea = $phase_number > 0 && $phase_number % 2 === 0;
        $seas_played = intdiv(max(0, $phase_number - 1), 2) + ($in_sea ? $phase_progress : 0);
        // Median rounds in simulated games
        $expected_seas = [2 => 10, 3 => 6, 4 => 5][$players] ?? 4;
        $prior_weight = 3;
        $pace = ($done + $prior_weight / $expected_seas) / ($seas_played + $prior_weight);
        // Reaching the end condition still plays out the current Sea Phase (or the next one, from an Island Phase).
        $seas_left = max((1 - $done) / $pace, $in_sea ? 1 - $phase_progress : 1);
        // Setup, then an Island and a Sea Phase per round; the game ends after a Sea Phase.
        $total = 1 + 2 * ($seas_played + $seas_left);
        return min(99, (int) round(100 * $elapsed / $total));
    }

    function getPlayerInfo(?int $player_id = null)
    {
        // Deliberately uncached: this carries player_score, and the previous static cache both
        // went stale after scoring and ignored $player_id (caching one row for every later call).
        $sql = "SELECT player_id, player_no, player_name, player_score, player_score_aux, player_ship, player_ship2, player_color
                FROM player";
        if ($player_id !== null) {
            $sql .= " WHERE player_id = $player_id";
        }
        return $this->getCollectionFromDB($sql);
    }

    function subindexArray($arr_arr, $top_key)
    {
        print $top_key;
        $new_arr = [];
        foreach ($arr_arr as $arr) {
            unset($arr[$top_key]);
            $new_arr[$top_key] = $arr;
        }
    }

    /**
     * Debug logging, to the server log in Studio only: production keeps its logs for real
     * problems. Use these rather than the framework's trace() and dump().
     */
    function mytrace(string $msg)
    {
        if (self::getBgaEnvironment() === "studio") {
            $this->trace("[SoH] " . $msg);
        }
    }

    function mydump(string $label, mixed $data)
    {
        if (self::getBgaEnvironment() === "studio") {
            $this->dump($label, $data);
        }
    }
    //////////////////////////////////////////////////////////////////////////////
    //////////// Utility functions
    ////////////

    /*
        In this space, you can put any utility methods useful for your game logic
    */
    public function getStateName()
    {
        return $this->gamestate->getCurrentMainState();
    }

    function getPlayerColor(string $player_id)
    {
        // Get player color
        $sql = "SELECT
                    player_id, player_color
                FROM
                    player 
                WHERE 
                    player_id = $player_id
               ";
        $player = $this->getNonEmptyObjectFromDb($sql);
        return $player["player_color"];
    }

    /** Infamy per resource in a Barter exchange (see CaptainAbilities). */
    private const BARTER_RATES = ["sail" => 1, "cannonball" => 2, "doubloon" => 3];

    ///////////////////////////////////////////////////////////////////////////////////:
    ////////// DB upgrade
    //////////

    /*
        upgradeTableDb:
        
        You don't have to care about this until your game has been published on BGA.
        Once your game is on BGA, this method is called everytime the system detects a game running with your old
        Database scheme.
        In this case, if you change your Database scheme, you just have to apply the needed changes in order to
        update the game database and allow the game to continue to run with your new version.
    
    */

    function upgradeTableDb($from_version)
    {
        // $from_version is the current version of this game database, in numerical form.
        // For example, if the game was running with a release of your game named "140430-1345",
        // $from_version is equal to 1404301345

        // Example:
        //        if( $from_version <= 1404301345 )
        //        {
        //            // ! important ! Use DBPREFIX_<table_name> for all tables
        //
        //            $sql = "ALTER TABLE DBPREFIX_xxxxxxx ....";
        //            self::applyDbUpgradeToAllDB( $sql );
        //        }
        //        if( $from_version <= 1405061421 )
        //        {
        //            // ! important ! Use DBPREFIX_<table_name> for all tables
        //
        //            $sql = "CREATE TABLE DBPREFIX_xxxxxxx ....";
        //            self::applyDbUpgradeToAllDB( $sql );
        //        }
        //        // Please add your future database scheme changes here
        //
        //
    }

    /**
     * Studio only (debug_ functions aren't callable in production): play every seat with the zombie
     * moves to the end of the current island or sea phase, stopping at the first decision of the
     * next one (or the end of the game). Pressed during the draft, it plays to the first island
     * phase. playUntil can't play card purchases' private states (it plays the claimants in the
     * parent state, which has no 'completedPurchases' transition), so the zombie purchases are made here.
     */
    public function debug_playToEndOfPhase(): void
    {
        $phase = $this->getGameStateValue("phase_number");
        $state = fn() => $this->gamestate->getCurrentMainStateId();
        while (true) {
            if ($state() === STATE_CARD_PURCHASES) {
                foreach ($this->gamestate->getActivePlayerList() as $player_id) {
                    $this->zombiePurchases((int) $player_id);
                }
                if ($state() === STATE_CARD_PURCHASES) {
                    throw new \Bga\GameFramework\SystemException("Card purchases didn't finish after every seat completed them");
                }
            }
            if ($this->getGameStateValue("phase_number") != $phase || $state() === STATE_END_GAME) {
                return;
            }
            $this->debug->playUntil(fn(int $count) => $count >= 1000 || $state() === STATE_CARD_PURCHASES
                || $this->getGameStateValue("phase_number") != $phase);
            if ($state() !== STATE_CARD_PURCHASES) {
                return;
            }
        }
    }

    /**
     * Studio only: a firing range for the heavy gun / double gun crew displays. Plays on to the next
     * sea turn, gives the active player both Ship of the Line upgrades, cannonballs and the fire / 2 x
     * fire / 3 x fire market card, and lines every ship up on row 2 broadside to it, nearest first,
     * alternating left and right. Rewrites state without notifications: reload the page afterwards.
     */
    public function debug_firingRange(): void
    {
        for ($i = 0; $i < 3 && $this->gamestate->getCurrentMainStateId() !== STATE_SEA_TURN; $i++) {
            $this->debug_playToEndOfPhase();
        }
        if ($this->gamestate->getCurrentMainStateId() !== STATE_SEA_TURN) {
            throw new \Bga\GameFramework\SystemException("No sea turn to set the firing range up in");
        }
        $player_id = (int) $this->getActivePlayerId();
        $ship_arg = $this->activeShipArg($player_id);
        $targets = array_values(array_filter(
            $this->seaboard->getAllObjectsFlat(),
            fn($o) => $o["type"] === "player_ship" && $o["arg"] != $ship_arg,
        ));
        if (count($targets) < 2) {
            throw new \Bga\GameFramework\SystemException("The firing range needs a ship on each side: play with 3+ players");
        }

        foreach (["ship_of_the_line_heavy_guns", "ship_of_the_line_double_gun_crews"] as $upgrade_key) {
            self::DbQuery("REPLACE INTO player_ship_upgrades (player_id, upgrade_key, is_activated) VALUES ('$player_id', '$upgrade_key', 1)");
        }
        $this->playerSetResourceCount($player_id, "cannonball", 10);

        $fire_card_type = null;
        foreach ($this->playable_cards as $card_type => $card) {
            $choices = $card["actions"][0]["choices"] ?? [];
            if (in_array(PrimitiveCardPlayAction::FIRE3->value, array_column($choices, "action"), true)) {
                $fire_card_type = $card_type;
            }
        }
        $fire_cards = $this->cards->getCardsOfType($fire_card_type);
        if ($fire_card_type === null || count($fire_cards) === 0) {
            throw new \Bga\GameFramework\SystemException("No fire / 2 x fire / 3 x fire card to hand out");
        }
        $this->cards->moveCard((int) reset($fire_cards)["id"], "hand", $player_id);

        // Shots stop at rocks; on row 2 they would hide the ships behind them.
        foreach ($this->seaboard->getAllObjectsFlat() as $o) {
            if ($o["y"] == 2 && $o["type"] === "rock") {
                $this->seaboard->removeObject($o["x"], $o["y"], $o["type"], $o["arg"]);
            }
        }
        $ship = $this->seaboard->findObject("player_ship", $ship_arg);
        $this->seaboard->removeObject($ship["x"], $ship["y"], "player_ship", $ship_arg);
        $this->seaboard->placeObject(2, 2, ["type" => "player_ship", "arg" => $ship_arg, "heading" => Heading::NORTH]);
        $squares = [[1, 2], [3, 2], [0, 2], [4, 2], [5, 2]];
        foreach ($targets as $i => $target) {
            $this->seaboard->removeObject($target["x"], $target["y"], "player_ship", $target["arg"]);
            [$x, $y] = $squares[$i];
            $this->seaboard->placeObject($x, $y, ["type" => "player_ship", "arg" => $target["arg"], "heading" => Heading::NORTH]);
        }
    }

    /**
     * Studio only: Nimble Hull ramming on its repeated maneuver.
     * Plays on to the next sea turn and gives the active player an active Nimble Hull, resources and
     * the left-or-right-then-fire card (image 41). Their ship faces north at (2,4) and a target sits
     * at (4,4): "right" resolved twice ends the first resolution (which fires) at (3,3) facing east,
     * and the repeated maneuver turns south and rams; the repeat does not fire. Rewrites
     * state without notifications: reload the page afterwards.
     */
    public function debug_nimbleHullRam(): void
    {
        $this->nimbleHullRamSetup([4, 4]);
    }

    /**
     * Studio only: as debug_nimbleHullRam, but the target sits at (3,3), so "right" rams on the first
     * resolution: after the collision (and its pivot) the player is offered the maneuver again.
     */
    public function debug_nimbleHullFirstRam(): void
    {
        $this->nimbleHullRamSetup([3, 3]);
    }

    private function nimbleHullRamSetup(array $target): void
    {
        for ($i = 0; $i < 3 && $this->gamestate->getCurrentMainStateId() !== STATE_SEA_TURN; $i++) {
            $this->debug_playToEndOfPhase();
        }
        if ($this->gamestate->getCurrentMainStateId() !== STATE_SEA_TURN) {
            throw new \Bga\GameFramework\SystemException("No sea turn to set the ram up in");
        }
        $player_id = (int) $this->getActivePlayerId();
        $ship_arg = $this->activeShipArg($player_id);
        $others = array_values(array_filter(
            $this->seaboard->getAllObjectsFlat(),
            fn($o) => $o["type"] === "player_ship" && $o["arg"] != $ship_arg,
        ));
        if (count($others) === 0) {
            throw new \Bga\GameFramework\SystemException("Nothing to ram: play with 2+ players");
        }

        self::DbQuery("REPLACE INTO player_ship_upgrades (player_id, upgrade_key, is_activated) VALUES ('$player_id', 'sloop_of_war_nimble_hull', 1)");
        $this->clearUpgradeUses(["sloop_of_war_nimble_hull"]);
        foreach (["sail" => 10, "cannonball" => 10, "doubloon" => 10] as $resource => $count) {
            $this->playerSetResourceCount($player_id, $resource, $count);
        }

        $card_type = null;
        foreach ($this->playable_cards as $type => $card) {
            if (($card["image_id"] ?? null) === 41) {
                $card_type = $type;
            }
        }
        $cards = $card_type === null ? [] : $this->cards->getCardsOfType($card_type);
        if (count($cards) === 0) {
            throw new \Bga\GameFramework\SystemException("No left-or-right-then-fire card (image 41) to hand out");
        }
        $this->cards->moveCard((int) reset($cards)["id"], "hand", $player_id);

        // Clear the route, the target's square and the parking spots of everything but ships.
        $route = [[2, 4], [2, 3], [3, 3], [4, 3], [4, 4]];
        $parking = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]];
        foreach ($this->seaboard->getAllObjectsFlat() as $o) {
            if ($o["type"] === "player_ship") {
                $this->seaboard->removeObject($o["x"], $o["y"], $o["type"], (string) $o["arg"]);
            } elseif (in_array([$o["x"], $o["y"]], array_merge($route, $parking), true)) {
                $this->seaboard->removeObject($o["x"], $o["y"], $o["type"], (string) $o["arg"]);
            }
        }
        $this->seaboard->placeObject(2, 4, ["type" => "player_ship", "arg" => $ship_arg, "heading" => Heading::NORTH]);
        foreach ($others as $i => $other) {
            [$x, $y] = $i === 0 ? $target : $parking[$i - 1];
            $this->seaboard->placeObject($x, $y, ["type" => "player_ship", "arg" => $other["arg"], "heading" => Heading::NORTH]);
        }
    }

    /**
     * Studio only: Rally the Flags. Plays on to the next sea turn, makes the active player the Pirate
     * Queen with the green and tan flags and the Rally the Flags card in hand. With $flagOnBoard the
     * blue flag is on the board to take (or skip); without, they hold all four, so there is nothing
     * to take. Either way they lead on flags, so the card gains 1 Infamy. Reload the page afterwards.
     */
    public function debug_rallyTheFlags(bool $flagOnBoard = true): void
    {
        for ($i = 0; $i < 3 && $this->gamestate->getCurrentMainStateId() !== STATE_SEA_TURN; $i++) {
            $this->debug_playToEndOfPhase();
        }
        if ($this->gamestate->getCurrentMainStateId() !== STATE_SEA_TURN) {
            throw new \Bga\GameFramework\SystemException("No sea turn to rally the flags in");
        }
        $player_id = (int) $this->getActivePlayerId();
        self::DbQuery("UPDATE player_captain SET captain_key = 'pirate_queen' WHERE player_id = '$player_id'");
        $owned = $flagOnBoard ? ["green_flag", "tan_flag"] : $this->flagTokenKeys();
        foreach ($this->flagTokenKeys() as $flag) {
            $owner = in_array($flag, $owned, true) ? "'$player_id'" : "NULL";
            self::DbQuery("REPLACE INTO unique_tokens (player_id, token_key) VALUES ($owner, '$flag')");
        }
        $rally = array_key_first(array_filter(
            $this->playable_cards,
            fn($c) => ($c["actions"][0]["ability"] ?? null) === "rally_the_flags",
        ));
        $this->cards->createCards([["type" => $rally, "type_arg" => 0, "nbr" => 1]], "hand", $player_id);
    }

    /**
     * Studio only, during card purchases: makes the calling player the Merchant with a 2-doubloon
     * booty token and exactly the given resources, to buy several claimed cards with one token.
     * Reload the page afterwards.
     */
    public function debug_merchantBooty(int $cannonballs, int $sails, int $doubloons): void
    {
        $player_id = (int) $this->getCurrentPlayerId();
        self::DbQuery("UPDATE player_captain SET captain_key = 'merchant' WHERE player_id = '$player_id'");
        foreach ($this->getBootyTokensForPlayer($player_id) as $token) {
            $this->cards->moveCard($token["id"], "booty_discard");
        }
        $two_doubloons = $this->booty_tokens["booty_token_3"]["image_id"];
        $token = current(array_filter(
            $this->cards->getCardsOfType("booty", $two_doubloons),
            fn($c) => $c["location"] !== "booty_player",
        ));
        $this->cards->moveCard($token["id"], "booty_player", $player_id);
        foreach (["cannonball" => $cannonballs, "sail" => $sails, "doubloon" => $doubloons] as $resource => $count) {
            $this->playerSetResourceCount($player_id, $resource, $count);
        }
    }
}
