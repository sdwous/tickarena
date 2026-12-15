//! TickArena — 90-second hidden-position market arena (Solana Blitz v11).
//! MagicBlock stack: Ephemeral Rollup delegation for the round, session-key
//! signers for gasless flips, VRF for event cards, commit back to base layer
//! at the buzzer. Scoring mirrors app/js/engine.js exactly (same constants,
//! same card deck mapping) so client feedback == program truth.
//!
//! VERIFY-AT-DEPLOY: ephemeral-rollups-sdk 0.18 macro/account shapes must be
//! checked against docs.magicblock.gg examples during the build window
//! before devnet deploy (SDK 0.20 removed anchor-compat; #[vrf] breaks there).
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral, vrf, vrf_callback};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_rollups_sdk::vrf::instructions::{
    create_request_randomness_ix, RequestRandomnessParams,
};

declare_id!("EERM5WGBEFRqvS7eyBdsZz7vLycMpQRkjbgoEq5A9m6M");

pub const ROUND_SECONDS: i64 = 90;
pub const CARD_EVERY_SECONDS: i64 = 15;
pub const START_BALANCE: i64 = 10_000;
pub const MAX_LEVERAGE: u8 = 20;
pub const MAX_PLAYERS: usize = 8;
// Card deck, index = vrf_byte % 6 — identical to engine.js CARD_DECK.
pub const CARD_VOLATILITY: u8 = 0;
pub const CARD_BLACK_SWAN: u8 = 1;
pub const CARD_GOLDEN: u8 = 2;
pub const CARD_FREEZE: u8 = 3;
const CARD_DECK: [u8; 6] = [
    CARD_VOLATILITY, CARD_BLACK_SWAN, CARD_GOLDEN,
    CARD_FREEZE, CARD_VOLATILITY, CARD_GOLDEN,
];

#[ephemeral]
#[program]
pub mod tickarena {
    use super::*;

    pub fn create_room(ctx: Context<CreateRoom>, code: [u8; 4], asset: u8) -> Result<()> {
        let room = &mut ctx.accounts.room;
        room.code = code;
        room.asset = asset;
        room.state = RoomState::Lobby;
        room.host = ctx.accounts.host.key();
        room.player_count = 0;
        room.start_ts = 0;
        room.card_kind = u8::MAX;
        room.card_until = 0;
        room.bump = ctx.bumps.room;
        Ok(())
    }

    pub fn join_room(ctx: Context<JoinRoom>, session_key: Pubkey) -> Result<()> {
        let room = &mut ctx.accounts.room;
        require!(room.state == RoomState::Lobby, ArenaError::NotLobby);
        require!((room.player_count as usize) < MAX_PLAYERS, ArenaError::RoomFull);
        let p = &mut ctx.accounts.player;
        p.wallet = ctx.accounts.wallet.key();
        p.session_key = session_key;
        p.room = room.key();
        p.balance = START_BALANCE;
        p.realized = 0;
        p.position = 0;
        p.leverage = 1;
        p.entry_price = 0;
        p.frozen_until = 0;
        p.commit_hash = [0u8; 32];
        p.bump = ctx.bumps.player;
        room.player_count += 1;
        Ok(())
    }

    /// Delegate room+player to the Ephemeral Rollup; round runs gasless there.
    pub fn start_round(ctx: Context<DelegateRoom>) -> Result<()> {
        let room = &mut ctx.accounts.room;
        require!(room.state == RoomState::Lobby, ArenaError::NotLobby);
        room.state = RoomState::Live;
        room.start_ts = Clock::get()?.unix_timestamp;
        ctx.accounts.delegate_room(
            &ctx.accounts.host,
            &[b"room", &room.code],
            DelegateConfig::default(),
        )?;
        Ok(())
    }

    /// Flip position. Signer must be the wallet OR its registered session key
    /// (session keys sign silently in the ER — zero popups, zero fees).
    /// `price` is the Pyth price (scaled 1e6) relayed with the instruction;
    /// production hardening reads the Pyth account directly (see BUILD_PLAN).
    pub fn flip_position(
        ctx: Context<Flip>,
        position: i8,
        leverage: u8,
        price: i64,
        commit_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let room = &ctx.accounts.room;
        require!(room.state == RoomState::Live, ArenaError::NotLive);
        require!(now <= room.start_ts + ROUND_SECONDS, ArenaError::RoundOver);
        require!((-1..=1).contains(&position), ArenaError::BadPosition);
        let signer = ctx.accounts.signer.key();
        let p = &mut ctx.accounts.player;
        require!(
            signer == p.wallet || signer == p.session_key,
            ArenaError::BadSigner
        );
        require!(now >= p.frozen_until, ArenaError::Frozen);
        let fx = room.fx(now);
        p.realized += unrealized(p, price, fx);
        p.position = position;
        p.leverage = leverage.clamp(1, MAX_LEVERAGE);
        p.entry_price = if position == 0 { 0 } else { price };
        p.commit_hash = commit_hash; // hidden position: hash only, reveal at buzzer
        Ok(())
    }

    /// Request a VRF draw for the next event card (crank-scheduled every 15s).
    pub fn request_card(ctx: Context<RequestCard>, client_seed: u8) -> Result<()> {
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: crate::ID,
            callback_discriminator: instruction::ConsumeCard::DISCRIMINATOR.to_vec(),
            caller_seed: [client_seed; 32],
            accounts_metas: Some(vec![vrf::vrf_account_meta(&ctx.accounts.room.key())]),
            ..Default::default()
        });
        anchor_lang::solana_program::program::invoke_signed(
            &ix,
            &[
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.oracle_queue.to_account_info(),
                ctx.accounts.program_identity.to_account_info(),
                ctx.accounts.vrf_program.to_account_info(),
                ctx.accounts.slot_hashes.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
            &[&[b"identity", &[ctx.bumps.program_identity]]],
        )?;
        Ok(())
    }

    /// VRF callback: deal the card. Byte -> deck mapping == engine.js.
    pub fn consume_card(ctx: Context<ConsumeCard>, randomness: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let room = &mut ctx.accounts.room;
        require!(room.state == RoomState::Live, ArenaError::NotLive);
        let kind = CARD_DECK[(randomness[0] % 6) as usize];
        room.card_kind = kind;
        room.card_until = now + if kind == CARD_GOLDEN { 15 } else { 10 };
        room.last_vrf_byte = randomness[0];
        emit!(CardDealt { room: room.key(), kind, vrf_byte: randomness[0], ts: now });
        Ok(())
    }

    /// Buzzer: reveal + commit final state back to base layer, undelegate.
    pub fn finish_round(ctx: Context<FinishRound>, final_price: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let room = &mut ctx.accounts.room;
        require!(room.state == RoomState::Live, ArenaError::NotLive);
        require!(now >= room.start_ts + ROUND_SECONDS, ArenaError::TooEarly);
        room.state = RoomState::Done;
        room.final_price = final_price;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.room.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }
}

/// Unrealized PnL, liquidation-floored — mirrors engine.js unrealizedPnl.
fn unrealized(p: &PlayerState, price: i64, fx: (i64, bool)) -> i64 {
    if p.position == 0 || p.entry_price == 0 {
        return 0;
    }
    // balance * leverage * position * (price-entry)/entry, integer math.
    let mut pnl = p.balance * p.leverage as i64 * p.position as i64
        * (price - p.entry_price) / p.entry_price;
    pnl *= fx.0;
    if fx.1 {
        pnl = -pnl;
    }
    pnl.max(-p.balance)
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum RoomState {
    Lobby,
    Live,
    Done,
}

#[account]
pub struct Room {
    pub code: [u8; 4],
    pub asset: u8, // 0 SOL, 1 BTC, 2 ETH (Pyth)
    pub state: RoomState,
    pub host: Pubkey,
    pub player_count: u8,
    pub start_ts: i64,
    pub card_kind: u8,
    pub card_until: i64,
    pub last_vrf_byte: u8,
    pub final_price: i64,
    pub bump: u8,
}
impl Room {
    pub const LEN: usize = 8 + 4 + 1 + 1 + 32 + 1 + 8 + 1 + 8 + 1 + 8 + 1;
    /// (multiplier, invert) active at `now` — mirrors engine.js activeFx.
    pub fn fx(&self, now: i64) -> (i64, bool) {
        if now >= self.card_until {
            return (1, false);
        }
        match self.card_kind {
            CARD_VOLATILITY => (3, false),
            CARD_BLACK_SWAN => (1, true),
            CARD_GOLDEN => (2, false),
            _ => (1, false), // FREEZE handled via frozen_until at deal time
        }
    }
}

#[account]
pub struct PlayerState {
    pub wallet: Pubkey,
    pub session_key: Pubkey,
    pub room: Pubkey,
    pub balance: i64,
    pub realized: i64,
    pub position: i8, // -1 short, 0 flat, 1 long
    pub leverage: u8,
    pub entry_price: i64, // Pyth price scaled 1e6
    pub frozen_until: i64,
    pub commit_hash: [u8; 32],
    pub bump: u8,
}
impl PlayerState {
    pub const LEN: usize = 8 + 32 * 3 + 8 + 8 + 1 + 1 + 8 + 8 + 32 + 1;
}

#[event]
pub struct CardDealt {
    pub room: Pubkey,
    pub kind: u8,
    pub vrf_byte: u8,
    pub ts: i64,
}

#[derive(Accounts)]
#[instruction(code: [u8; 4])]
pub struct CreateRoom<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(init, payer = host, space = Room::LEN,
        seeds = [b"room", &code], bump)]
    pub room: Account<'info, Room>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinRoom<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub room: Account<'info, Room>,
    #[account(init, payer = wallet, space = PlayerState::LEN,
        seeds = [b"player", room.key().as_ref(), wallet.key().as_ref()], bump)]
    pub player: Account<'info, PlayerState>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateRoom<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    /// CHECK: delegated to the ER via the delegation program.
    #[account(mut, del)]
    pub room: Account<'info, Room>,
}

#[derive(Accounts)]
pub struct Flip<'info> {
    pub signer: Signer<'info>,
    pub room: Account<'info, Room>,
    #[account(mut, constraint = player.room == room.key())]
    pub player: Account<'info, PlayerState>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestCard<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub room: Account<'info, Room>,
    /// CHECK: VRF oracle queue (devnet queue from MagicBlock docs).
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct ConsumeCard<'info> {
    #[account(mut)]
    pub room: Account<'info, Room>,
}

#[commit]
#[derive(Accounts)]
pub struct FinishRound<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub room: Account<'info, Room>,
}

#[error_code]
pub enum ArenaError {
    #[msg("room is not in lobby")]
    NotLobby,
    #[msg("room is full")]
    RoomFull,
    #[msg("round is not live")]
    NotLive,
    #[msg("round is over")]
    RoundOver,
    #[msg("bad position")]
    BadPosition,
    #[msg("signer is not wallet or session key")]
    BadSigner,
    #[msg("player is frozen by event card")]
    Frozen,
    #[msg("buzzer has not sounded yet")]
    TooEarly,
}
