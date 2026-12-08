/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/solperp.json`.
 */
export type Solperp = {
  "address": "6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb",
  "metadata": {
    "name": "solperp",
    "version": "0.1.0",
    "spec": "0.1.0"
  },
  "instructions": [
    {
      "name": "acceptTransfer",
      "discriminator": [
        94,
        249,
        171,
        62,
        208,
        120,
        49,
        110
      ],
      "accounts": [
        {
          "name": "receiver",
          "signer": true
        },
        {
          "name": "market",
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "docs": [
            "The receiver must already have a trader account."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "receiver"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "addMargin",
      "discriminator": [
        211,
        238,
        238,
        90,
        223,
        228,
        228,
        76
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "market",
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        },
        {
          "name": "lazerFeed"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "addMarket",
      "docs": [
        "Lists any Pyth feed. The feed id and the price source (`oracle_kind`) are fixed for the life of the market:",
        "0 = PythPull (trustless, every real market), 1 = SignedDemo (server-signed, devnet liquidation demo only).",
        "The pool starts at the OI cap (mock USDC), which is also the most each side can ever hold."
      ],
      "discriminator": [
        41,
        137,
        185,
        126,
        69,
        139,
        254,
        55
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "index"
              }
            ]
          }
        },
        {
          "name": "authority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u16"
        },
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "marketParams"
            }
          }
        },
        {
          "name": "oracleKind",
          "type": "u8"
        }
      ]
    },
    {
      "name": "agentAddMargin",
      "discriminator": [
        92,
        215,
        88,
        242,
        106,
        0,
        82,
        66
      ],
      "accounts": [
        {
          "name": "delegate",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "relations": [
            "position"
          ]
        },
        {
          "name": "agentSession",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "market",
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        },
        {
          "name": "lazerFeed"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "agentClosePosition",
      "discriminator": [
        211,
        17,
        226,
        52,
        157,
        44,
        204,
        121
      ],
      "accounts": [
        {
          "name": "delegate",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "relations": [
            "position"
          ]
        },
        {
          "name": "agentSession",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "agentOpenPosition",
      "discriminator": [
        24,
        254,
        63,
        163,
        17,
        100,
        228,
        82
      ],
      "accounts": [
        {
          "name": "delegate",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "agentSession",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "arg",
                "path": "id"
              }
            ]
          }
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": "u64"
        },
        {
          "name": "isLong",
          "type": "bool"
        },
        {
          "name": "size",
          "type": "u64"
        },
        {
          "name": "margin",
          "type": "u64"
        },
        {
          "name": "limitPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "agentReducePosition",
      "discriminator": [
        246,
        157,
        204,
        251,
        183,
        155,
        158,
        237
      ],
      "accounts": [
        {
          "name": "delegate",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "relations": [
            "position"
          ]
        },
        {
          "name": "agentSession",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": [
        {
          "name": "size",
          "type": "u64"
        }
      ]
    },
    {
      "name": "agentRemoveMargin",
      "discriminator": [
        225,
        24,
        219,
        190,
        34,
        82,
        124,
        33
      ],
      "accounts": [
        {
          "name": "delegate",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "relations": [
            "position"
          ]
        },
        {
          "name": "agentSession",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "market",
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        },
        {
          "name": "lazerFeed"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "applyChange",
      "docs": [
        "Permissionless once the delay has passed (the admin role also needs the new admin's signature, so the",
        "role only moves to a key, or multisig, that can sign). Rent goes back to the admin."
      ],
      "discriminator": [
        248,
        177,
        9,
        41,
        50,
        98,
        255,
        50
      ],
      "accounts": [
        {
          "name": "protocol",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "proposal",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  112,
                  111,
                  115,
                  97,
                  108
                ]
              },
              {
                "kind": "arg",
                "path": "key"
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true
        },
        {
          "name": "validatorAllowlist",
          "docs": [
            "Singletons: only ever created at their PDA, so the account type is enough."
          ],
          "writable": true,
          "optional": true
        },
        {
          "name": "privacyConfig",
          "writable": true,
          "optional": true
        },
        {
          "name": "market",
          "writable": true,
          "optional": true
        },
        {
          "name": "newAdmin",
          "signer": true,
          "optional": true
        }
      ],
      "args": [
        {
          "name": "key",
          "type": {
            "array": [
              "u8",
              3
            ]
          }
        }
      ]
    },
    {
      "name": "approveAgent",
      "docs": [
        "Owner approves a delegate key that may ONLY open, close, and adjust margin until `expires_at`.",
        "`max_margin` caps margin per open/add-margin (6 decimals, 0 = unlimited). Replaces any prior session."
      ],
      "discriminator": [
        140,
        178,
        210,
        2,
        130,
        212,
        128,
        251
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "agentSession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "delegate",
          "type": "pubkey"
        },
        {
          "name": "expiresAt",
          "type": "i64"
        },
        {
          "name": "maxMargin",
          "type": "u64"
        }
      ]
    },
    {
      "name": "cancelBackupChange",
      "discriminator": [
        89,
        101,
        159,
        128,
        72,
        218,
        197,
        181
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "trader",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "cancelChange",
      "docs": [
        "Admin: withdraws a pending proposal."
      ],
      "discriminator": [
        100,
        30,
        4,
        148,
        3,
        244,
        243,
        168
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "proposal",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  112,
                  111,
                  115,
                  97,
                  108
                ]
              },
              {
                "kind": "arg",
                "path": "key"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "key",
          "type": {
            "array": [
              "u8",
              3
            ]
          }
        }
      ]
    },
    {
      "name": "cancelTransfer",
      "docs": [
        "Owner, owner's backup wallet, or the receiver (declining)."
      ],
      "discriminator": [
        50,
        32,
        70,
        130,
        142,
        41,
        111,
        175
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "trader",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "position.owner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "cancelWithdraw",
      "discriminator": [
        112,
        53,
        226,
        58,
        158,
        30,
        37,
        168
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "trader",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "claimErRescue",
      "docs": [
        "Permissionless on L1 once `er_ledger` is undelegated: credits `pending_rescue_collateral` to `backup_trader`."
      ],
      "discriminator": [
        104,
        32,
        196,
        142,
        225,
        248,
        243,
        63
      ],
      "accounts": [
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "er_ledger.owner",
                "account": "erLedger"
              }
            ]
          }
        },
        {
          "name": "backupTrader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "backup_trader.wallet",
                "account": "trader"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "closePosition",
      "discriminator": [
        123,
        134,
        81,
        0,
        49,
        68,
        98,
        98
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "commitEr",
      "docs": [
        "Commits (and optionally undelegates) `trader`, `er_ledger`, and any delegated `Position` PDAs",
        "in `remaining_accounts`. Owner or backup may commit or undelegate; an approved session key may",
        "commit snapshots only (`undelegate == false`)."
      ],
      "discriminator": [
        214,
        198,
        63,
        89,
        210,
        167,
        255,
        145
      ],
      "accounts": [
        {
          "name": "caller",
          "writable": true,
          "signer": true
        },
        {
          "name": "agentSession",
          "optional": true
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "trader.wallet",
                "account": "trader"
              }
            ]
          }
        },
        {
          "name": "ledgerPermission",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "erLedger"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "undelegate",
          "type": "bool"
        }
      ]
    },
    {
      "name": "delegateAccount",
      "docs": [
        "Delegates a per-user PDA to a MagicBlock ER validator:",
        "kind 0 = Trader, kind 1 = ErLedger, kind 2 = Position(id)."
      ],
      "discriminator": [
        149,
        150,
        170,
        9,
        177,
        52,
        163,
        180
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "validatorAllowlist",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  108,
                  105,
                  100,
                  97,
                  116,
                  111,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "bufferPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                85,
                225,
                135,
                225,
                116,
                76,
                250,
                233,
                62,
                42,
                103,
                64,
                98,
                54,
                244,
                122,
                123,
                223,
                230,
                99,
                17,
                89,
                186,
                171,
                41,
                202,
                229,
                201,
                40,
                48,
                114,
                64
              ]
            }
          }
        },
        {
          "name": "delegationRecordPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "pda",
          "writable": true
        },
        {
          "name": "ownerProgram",
          "address": "6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "id",
          "type": "u64"
        },
        {
          "name": "validator",
          "type": {
            "option": "pubkey"
          }
        }
      ]
    },
    {
      "name": "delegatePrivateAccount",
      "docs": [
        "L1: tops the Trader (kind 0) or ErLedger (kind 1) up with the permission rent, then delegates it."
      ],
      "discriminator": [
        24,
        205,
        215,
        14,
        137,
        125,
        102,
        42
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "validatorAllowlist",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  108,
                  105,
                  100,
                  97,
                  116,
                  111,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "bufferPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                85,
                225,
                135,
                225,
                116,
                76,
                250,
                233,
                62,
                42,
                103,
                64,
                98,
                54,
                244,
                122,
                123,
                223,
                230,
                99,
                17,
                89,
                186,
                171,
                41,
                202,
                229,
                201,
                40,
                48,
                114,
                64
              ]
            }
          }
        },
        {
          "name": "delegationRecordPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "pda",
          "writable": true
        },
        {
          "name": "ownerProgram",
          "address": "6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "validator",
          "type": {
            "option": "pubkey"
          }
        }
      ]
    },
    {
      "name": "delegatePrivateSlot",
      "docs": [
        "L1: tops a private slot up with the permission rent, then delegates it. Any wallet may pay."
      ],
      "discriminator": [
        182,
        5,
        132,
        80,
        48,
        104,
        13,
        29
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "validatorAllowlist",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  108,
                  105,
                  100,
                  97,
                  116,
                  111,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "bufferPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                85,
                225,
                135,
                225,
                116,
                76,
                250,
                233,
                62,
                42,
                103,
                64,
                98,
                54,
                244,
                122,
                123,
                223,
                230,
                99,
                17,
                89,
                186,
                171,
                41,
                202,
                229,
                201,
                40,
                48,
                114,
                64
              ]
            }
          }
        },
        {
          "name": "delegationRecordPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "pda",
          "writable": true
        },
        {
          "name": "ownerProgram",
          "address": "6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seed",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "validator",
          "type": {
            "option": "pubkey"
          }
        }
      ]
    },
    {
      "name": "deposit",
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "authority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "userToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "erClaimPrivateSlot",
      "docs": [
        "ER: the owner (or their session key) proves `sha256(owner || nonce) == seed` and takes the slot.",
        "Run it in the same transaction as `er_set_privacy` so the slot is never readable while owned."
      ],
      "discriminator": [
        11,
        223,
        22,
        46,
        137,
        112,
        7,
        53
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "agentSession",
          "optional": true
        },
        {
          "name": "position",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "erClosePosition",
      "docs": [
        "Closes a position inside the ER (owner or approved session key) and clears the slot for reuse."
      ],
      "discriminator": [
        114,
        249,
        188,
        37,
        55,
        226,
        28,
        60
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "relations": [
            "position"
          ]
        },
        {
          "name": "agentSession",
          "optional": true
        },
        {
          "name": "market",
          "docs": [
            "Read-only on L1 so base-layer trades are never blocked."
          ],
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "erLiquidate",
      "docs": [
        "ER liquidation, for positions that live in a (private) ER session. Permissionless: any wallet whose",
        "Trader is delegated to the same ER can call it and receives the liquidation fee in that Trader, exactly",
        "as `liquidate` does on Solana (same price checks, same health math, same fee).",
        "",
        "Blind liquidation of private slots: a non-member cannot read a private slot, so it does not know the",
        "slot's owner or market. It may still try (slot, owner, market) guesses. Every \"no\" (empty slot, other",
        "owner, other market, healthy) fails with the SAME error `NotLiquidatable`, so a failed guess reveals",
        "only one bit to the caller: \"not liquidatable with these accounts\"."
      ],
      "discriminator": [
        213,
        138,
        42,
        169,
        149,
        159,
        87,
        50
      ],
      "accounts": [
        {
          "name": "liquidator",
          "signer": true
        },
        {
          "name": "market"
        },
        {
          "name": "owner"
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "docs": [
            "Owner and market are checked in the handler, so every miss fails the same way."
          ],
          "writable": true
        },
        {
          "name": "liquidatorTrader",
          "docs": [
            "The liquidator's own Trader, delegated to the same ER; receives the fee.",
            "Must differ from `trader`: two copies of one account would overwrite each other on exit."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "liquidator"
              }
            ]
          }
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "erOpenPosition",
      "docs": [
        "Opens a position inside the ER using a pre-allocated delegated `Position` slot.",
        "Supports both direct owner signing and approved session-key (`agent_session`) signing.",
        "Shared `Market` stays read-only on L1; pool/OI deltas accumulate in per-user `ErLedger`."
      ],
      "discriminator": [
        232,
        60,
        127,
        131,
        194,
        239,
        198,
        171
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "agentSession",
          "optional": true
        },
        {
          "name": "market",
          "docs": [
            "Read-only on L1 so base-layer trades are never blocked."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "docs": [
            "The wallet-seeded slot `[b\"position\", owner, id]`, or a private slot the owner has claimed."
          ],
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": "u64"
        },
        {
          "name": "isLong",
          "type": "bool"
        },
        {
          "name": "size",
          "type": "u64"
        },
        {
          "name": "margin",
          "type": "u64"
        },
        {
          "name": "limitPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "erReducePosition",
      "docs": [
        "Partial close inside the ER (owner or approved session key); see `reduce_position`."
      ],
      "discriminator": [
        220,
        156,
        249,
        215,
        237,
        171,
        143,
        22
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "relations": [
            "position"
          ]
        },
        {
          "name": "agentSession",
          "optional": true
        },
        {
          "name": "market",
          "docs": [
            "Read-only on L1 so base-layer trades are never blocked."
          ],
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": [
        {
          "name": "size",
          "type": "u64"
        }
      ]
    },
    {
      "name": "erSetPrivacy",
      "docs": [
        "ER: creates (private) or rewrites the permission of each `(account, permission)` pair in",
        "`remaining_accounts`: the owner's Trader, ErLedger and claimed private slots. Members are",
        "rebuilt every time: owner + backup + keeper + session key + `viewers` (max 8)."
      ],
      "discriminator": [
        72,
        213,
        229,
        21,
        44,
        172,
        206,
        191
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "agentSession",
          "optional": true
        },
        {
          "name": "trader",
          "docs": [
            "Read for the backup wallet. May also be one of the targets in `remaining_accounts`."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "privacyConfig",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  118,
                  97,
                  99,
                  121,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "permissionProgram",
          "address": "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "viewers",
          "type": {
            "vec": "pubkey"
          }
        }
      ]
    },
    {
      "name": "faucet",
      "discriminator": [
        0,
        98,
        59,
        30,
        144,
        142,
        113,
        12
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "authority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true
        },
        {
          "name": "userToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "finalizeBackup",
      "discriminator": [
        206,
        174,
        187,
        98,
        42,
        114,
        28,
        3
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "initErLedger",
      "docs": [
        "Initializes the per-user ER ledger PDA (once per wallet, on L1).",
        "Keeps shared `Market` accounts on L1 while tracking per-user pool/OI deltas during ER sessions."
      ],
      "discriminator": [
        211,
        3,
        95,
        101,
        180,
        108,
        175,
        79
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initPositionSlot",
      "docs": [
        "Pre-allocates a reusable empty `Position` PDA slot on L1 so it can be delegated to the ER",
        "and opened/closed repeatedly at ~10 ms without L1 account creation."
      ],
      "discriminator": [
        155,
        44,
        117,
        58,
        36,
        242,
        209,
        164
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "arg",
                "path": "id"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initPrivateSlot",
      "docs": [
        "L1: creates an empty private Position slot at `[b\"ppos\", seed]`, `seed = sha256(owner || nonce)`.",
        "Any wallet may pay (the app uses the session key), so the owner's wallet never touches it on L1."
      ],
      "discriminator": [
        141,
        1,
        163,
        213,
        24,
        135,
        217,
        90
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  112,
                  111,
                  115
                ]
              },
              {
                "kind": "arg",
                "path": "seed"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seed",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "initProtocol",
      "discriminator": [
        3,
        188,
        141,
        237,
        225,
        226,
        232,
        210
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "protocol",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "authority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "transferDelay",
          "type": "i64"
        },
        {
          "name": "backupDelay",
          "type": "i64"
        }
      ]
    },
    {
      "name": "initTrader",
      "docs": [
        "Permissionless: anyone may pay to create a trader account for `wallet`, so a backup wallet",
        "that has never used the app can still receive a rescue."
      ],
      "discriminator": [
        115,
        9,
        61,
        143,
        106,
        184,
        7,
        247
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "wallet"
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "wallet"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "isLiquidatable",
      "docs": [
        "Returns ONE byte of return data (1 = liquidatable now, 0 = not) for `position` at `market`'s trustless",
        "price, using exactly `er_liquidate`'s rule. Needs no owner. 0 for an empty slot or another market."
      ],
      "discriminator": [
        29,
        5,
        81,
        55,
        10,
        24,
        128,
        199
      ],
      "accounts": [
        {
          "name": "market"
        },
        {
          "name": "position"
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "liquidate",
      "docs": [
        "Permissionless. Whatever is left after loss and fee goes back to the position owner."
      ],
      "discriminator": [
        223,
        179,
        226,
        125,
        48,
        46,
        39,
        74
      ],
      "accounts": [
        {
          "name": "liquidator",
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "owner",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "liquidatorTrader",
          "docs": [
            "Must differ from `trader`: two copies of one account would overwrite each other on exit."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "liquidator"
              }
            ]
          }
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": []
    },
    {
      "name": "openPosition",
      "docs": [
        "`size` has 9 decimals. `limit_price` (10 decimals) is the worst acceptable entry; 0 = none."
      ],
      "discriminator": [
        135,
        128,
        47,
        77,
        15,
        152,
        240,
        49
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "arg",
                "path": "id"
              }
            ]
          }
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": "u64"
        },
        {
          "name": "isLong",
          "type": "bool"
        },
        {
          "name": "size",
          "type": "u64"
        },
        {
          "name": "margin",
          "type": "u64"
        },
        {
          "name": "limitPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "processUndelegation",
      "discriminator": [
        196,
        28,
        41,
        206,
        48,
        37,
        51,
        167
      ],
      "accounts": [
        {
          "name": "baseAccount",
          "writable": true
        },
        {
          "name": "buffer",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "baseAccount"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62
              ]
            }
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "accountSeeds",
          "type": {
            "vec": "bytes"
          }
        }
      ]
    },
    {
      "name": "proposeChange",
      "docs": [
        "Admin: publishes a change that weakens a protection (or hands over the admin role). Anyone can read the",
        "proposal on chain; it can be applied ADMIN_DELAY later. One pending proposal per kind (and market)."
      ],
      "discriminator": [
        167,
        211,
        18,
        222,
        93,
        215,
        74,
        159
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "proposal",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  112,
                  111,
                  115,
                  97,
                  108
                ]
              },
              {
                "kind": "arg",
                "path": "change"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "change",
          "type": {
            "defined": {
              "name": "adminChange"
            }
          }
        }
      ]
    },
    {
      "name": "proposeTransfer",
      "docs": [
        "To the registered backup: instant. To anyone else: timelock, then the receiver must accept."
      ],
      "discriminator": [
        140,
        86,
        133,
        124,
        253,
        226,
        251,
        195
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": [
        {
          "name": "newOwner",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "quotePrice",
      "docs": [
        "Read-only: runs the same price checks a trade would, and returns `(price, conf)` (10 decimals, u64 LE)",
        "as return data. `venue`: 0 = Solana, 1 = ER, 2 = either. For clients/keepers to test a feed by simulation."
      ],
      "discriminator": [
        105,
        5,
        163,
        213,
        9,
        51,
        124,
        90
      ],
      "accounts": [
        {
          "name": "market"
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": [
        {
          "name": "venue",
          "type": "u8"
        }
      ]
    },
    {
      "name": "reducePosition",
      "docs": [
        "Partial close: closes `size` (9 decimals, less than the whole position) at the current price, exactly like a",
        "full close of that part, with a proportional share of the margin. The rest stays open with the same entry."
      ],
      "discriminator": [
        96,
        202,
        33,
        80,
        24,
        197,
        33,
        77
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        }
      ],
      "args": [
        {
          "name": "size",
          "type": "u64"
        }
      ]
    },
    {
      "name": "removeMargin",
      "discriminator": [
        227,
        105,
        231,
        23,
        236,
        26,
        6,
        32
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "market",
          "relations": [
            "position"
          ]
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "oracle",
          "docs": [
            "SignedDemo market only (with `instructions`); ignored for PythPull markets."
          ]
        },
        {
          "name": "instructions"
        },
        {
          "name": "priceFeed"
        },
        {
          "name": "lazerFeed"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "requestWithdraw",
      "docs": [
        "Wallets with a backup must announce withdrawals first. Without this, whoever steals the key",
        "could skip the transfer timelock by closing the position and withdrawing the cash."
      ],
      "discriminator": [
        137,
        95,
        187,
        96,
        250,
        138,
        31,
        182
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "rescueInEr",
      "docs": [
        "Mid-session backup rescue inside the ER. Works even when `backup_trader` is NOT delegated (or not yet initialized).",
        "Immediately reassigns all open positions to `backup`, locks/zeroes victim `trader.collateral` into",
        "`er_ledger.pending_rescue_collateral`, and calls `commit_and_undelegate_accounts` on `[trader, er_ledger, ...positions]`",
        "so the attacker is locked out immediately and `backup` can claim the collateral on L1 via `claim_er_rescue`."
      ],
      "discriminator": [
        114,
        211,
        86,
        40,
        53,
        105,
        134,
        17
      ],
      "accounts": [
        {
          "name": "caller",
          "writable": true,
          "signer": true
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "trader.wallet",
                "account": "trader"
              }
            ]
          }
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "withCollateral",
          "type": "bool"
        }
      ]
    },
    {
      "name": "rescueToBackup",
      "docs": [
        "Instantly move positions (passed as remaining accounts) and optionally all free collateral",
        "to the backup wallet. Callable by the owner or the backup. Deliberately needs no oracle and",
        "no health check, so nothing can block a rescue; liquidation still applies to the new owner."
      ],
      "discriminator": [
        127,
        67,
        126,
        87,
        195,
        182,
        234,
        224
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "backupTrader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "trader.backup",
                "account": "trader"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "withCollateral",
          "type": "bool"
        }
      ]
    },
    {
      "name": "reserveErCapacity",
      "docs": [
        "L1, owner only, while the ErLedger is on Solana (before delegating it): moves `long` / `short` of the",
        "market's OI cap, and pool to back them (the larger of the two), into this wallet's ER session. ER opens",
        "on this market are bounded by it and ER winners are paid from it; `settle_er_market` returns the rest.",
        "The total reserved per side is limited by free collateral x max leverage, like an L1 open, and the",
        "pool left behind must still cover every Solana position (same rule as `open_position`)."
      ],
      "discriminator": [
        37,
        210,
        12,
        1,
        244,
        25,
        204,
        197
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "trader",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "erLedger",
          "docs": [
            "Must be on Solana (owned by this program), i.e. not delegated."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "long",
          "type": "u64"
        },
        {
          "name": "short",
          "type": "u64"
        }
      ]
    },
    {
      "name": "revokeAgent",
      "docs": [
        "Immediately revokes the active session key and refunds its rent to the owner."
      ],
      "discriminator": [
        227,
        60,
        209,
        125,
        240,
        117,
        163,
        73
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "agentSession"
          ]
        },
        {
          "name": "agentSession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "setBackup",
      "docs": [
        "The first backup is instant. Any later change (including removal, by passing the default",
        "key) waits out a timelock during which the *current* backup can cancel it or rescue."
      ],
      "discriminator": [
        89,
        152,
        8,
        84,
        156,
        5,
        166,
        78
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "newBackup",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setDelays",
      "docs": [
        "Admin: longer user timelocks apply at once; shorter ones weaken a protection, so they wait ADMIN_DELAY as a",
        "`propose_change` proposal. Transfers already in flight keep the deadline they started with."
      ],
      "discriminator": [
        18,
        56,
        143,
        125,
        147,
        15,
        199,
        108
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "transferDelay",
          "type": "i64"
        },
        {
          "name": "backupDelay",
          "type": "i64"
        }
      ]
    },
    {
      "name": "setKeeper",
      "docs": [
        "Admin: the keeper is a member of every private account, so it can see and liquidate positions. Only the",
        "first keeper is set here; replacing it (a new wallet that sees new private accounts) waits ADMIN_DELAY."
      ],
      "discriminator": [
        102,
        94,
        23,
        78,
        157,
        222,
        243,
        214
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "privacyConfig",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  118,
                  97,
                  99,
                  121,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "keeper",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setLazerFeed",
      "docs": [
        "Admin, ONCE per market: the Pyth Lazer feed the MagicBlock oracle publishes for this market inside ERs,",
        "and its exponent (from pyth_lazer_list.json; the account's own exponent field is wrong). Cannot be changed",
        "afterwards, and the market's price source (`oracle_kind`) is never changeable."
      ],
      "discriminator": [
        168,
        96,
        31,
        147,
        246,
        40,
        22,
        131
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "lazerId",
          "type": "u32"
        },
        {
          "name": "expo",
          "type": "i8"
        }
      ]
    },
    {
      "name": "setMaxPriceAge",
      "docs": [
        "Admin: this market's Pyth price age limit (MIN_PRICE_AGE..=MAX_PRICE_AGE seconds). Shorter is safer for",
        "the pool, so it applies at once; a longer limit (a wider window to pick prices from) waits ADMIN_DELAY",
        "as a `propose_change` proposal."
      ],
      "discriminator": [
        10,
        95,
        102,
        138,
        170,
        177,
        225,
        67
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "maxAge",
          "type": "u16"
        }
      ]
    },
    {
      "name": "setOracle",
      "docs": [
        "Sets who may sign prices and how old they may be. Takes effect at once: the admin is trusted here,",
        "and a leaked signer key has to be replaceable immediately."
      ],
      "discriminator": [
        186,
        128,
        81,
        104,
        74,
        79,
        18,
        224
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "oracle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  111,
                  114,
                  97,
                  99,
                  108,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "signer",
          "type": "pubkey"
        },
        {
          "name": "maxPriceAge",
          "type": "i64"
        }
      ]
    },
    {
      "name": "setValidators",
      "docs": [
        "Admin: the ER validators accounts may be delegated to (at most MAX_VALIDATORS; replaces the list).",
        "Without it, whoever holds a stolen key could delegate the Trader and Positions to a validator that never",
        "runs or gives them back, so neither `rescue_to_backup` (Solana) nor `rescue_in_er` could reach them.",
        "The first list applies at once, and so does removing validators; adding one waits ADMIN_DELAY as a",
        "`propose_change` proposal, so users can leave before a validator they do not trust is approved."
      ],
      "discriminator": [
        159,
        87,
        25,
        94,
        40,
        172,
        118,
        3
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "protocol"
          ]
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "validatorAllowlist",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  108,
                  105,
                  100,
                  97,
                  116,
                  111,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "validators",
          "type": {
            "vec": "pubkey"
          }
        }
      ]
    },
    {
      "name": "settleErMarket",
      "docs": [
        "Permissionless on L1 once `er_ledger` is undelegated: settles per-user ER pool/OI deltas into the shared `Market`."
      ],
      "discriminator": [
        151,
        205,
        139,
        173,
        121,
        159,
        96,
        173
      ],
      "accounts": [
        {
          "name": "erLedger",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  114,
                  95,
                  108,
                  101,
                  100,
                  103,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "er_ledger.owner",
                "account": "erLedger"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.index",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "undelegatePosition",
      "docs": [
        "Commits and undelegates a single delegated `Position` owned by `caller` (e.g., after accepting a transfer in ER)."
      ],
      "discriminator": [
        161,
        150,
        147,
        126,
        236,
        24,
        115,
        164
      ],
      "accounts": [
        {
          "name": "caller",
          "writable": true,
          "signer": true
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "withdraw",
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "protocol",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "authority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "userToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "agentSession",
      "discriminator": [
        25,
        98,
        70,
        4,
        139,
        110,
        56,
        102
      ]
    },
    {
      "name": "erLedger",
      "discriminator": [
        255,
        89,
        42,
        192,
        56,
        249,
        183,
        113
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "oracle",
      "discriminator": [
        139,
        194,
        131,
        179,
        140,
        179,
        229,
        244
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    },
    {
      "name": "privacyConfig",
      "discriminator": [
        165,
        149,
        218,
        209,
        148,
        237,
        242,
        159
      ]
    },
    {
      "name": "proposal",
      "discriminator": [
        26,
        94,
        189,
        187,
        116,
        136,
        53,
        33
      ]
    },
    {
      "name": "protocol",
      "discriminator": [
        45,
        39,
        101,
        43,
        115,
        72,
        131,
        40
      ]
    },
    {
      "name": "trader",
      "discriminator": [
        74,
        133,
        32,
        105,
        47,
        50,
        5,
        238
      ]
    },
    {
      "name": "validatorAllowlist",
      "discriminator": [
        157,
        167,
        114,
        60,
        118,
        214,
        46,
        193
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "badOracle",
      "msg": "This transaction has no valid signed price for this market"
    },
    {
      "code": 6001,
      "name": "stalePrice",
      "msg": "The signed price is too old, try again in a moment"
    },
    {
      "code": 6002,
      "name": "priceUncertain",
      "msg": "Pyth price is too uncertain right now"
    },
    {
      "code": 6003,
      "name": "badAmount",
      "msg": "Invalid amount"
    },
    {
      "code": 6004,
      "name": "badWallet",
      "msg": "Invalid wallet"
    },
    {
      "code": 6005,
      "name": "notEnoughCollateral",
      "msg": "Not enough free collateral"
    },
    {
      "code": 6006,
      "name": "tooMuchLeverage",
      "msg": "Over this market's leverage limit"
    },
    {
      "code": 6007,
      "name": "slippage",
      "msg": "Price moved past your limit"
    },
    {
      "code": 6008,
      "name": "poolFull",
      "msg": "Open interest limit reached"
    },
    {
      "code": 6009,
      "name": "healthy",
      "msg": "Position is healthy and cannot be liquidated"
    },
    {
      "code": 6010,
      "name": "unhealthy",
      "msg": "Position is too close to liquidation to transfer"
    },
    {
      "code": 6011,
      "name": "transferPending",
      "msg": "A transfer is pending on this position"
    },
    {
      "code": 6012,
      "name": "nothingPending",
      "msg": "Nothing is pending"
    },
    {
      "code": 6013,
      "name": "timelocked",
      "msg": "Still timelocked"
    },
    {
      "code": 6014,
      "name": "withdrawNotRequested",
      "msg": "This wallet has a backup: request the withdrawal first"
    },
    {
      "code": 6015,
      "name": "noBackup",
      "msg": "No backup wallet is set"
    },
    {
      "code": 6016,
      "name": "faucetCooldown",
      "msg": "Faucet: one claim every 10 minutes"
    },
    {
      "code": 6017,
      "name": "unauthorized",
      "msg": "Not allowed"
    },
    {
      "code": 6018,
      "name": "badMarket",
      "msg": "Invalid market settings"
    },
    {
      "code": 6019,
      "name": "badExpiry",
      "msg": "Invalid session expiry"
    },
    {
      "code": 6020,
      "name": "sessionExpired",
      "msg": "Session key has expired"
    },
    {
      "code": 6021,
      "name": "overSessionLimit",
      "msg": "Over session key margin limit"
    },
    {
      "code": 6022,
      "name": "slotInUse",
      "msg": "ER position slot is already in use"
    },
    {
      "code": 6023,
      "name": "erLedgerFull",
      "msg": "ER ledger market delta slots full; settle to L1 first"
    },
    {
      "code": 6024,
      "name": "nothingToClaim",
      "msg": "No pending ER rescue collateral to claim"
    },
    {
      "code": 6025,
      "name": "privateSession",
      "msg": "Private session: close every position before leaving; snapshots to Solana are disabled"
    },
    {
      "code": 6026,
      "name": "privatePositionOpen",
      "msg": "A private position is still open"
    },
    {
      "code": 6027,
      "name": "tooManyViewers",
      "msg": "At most 8 viewers"
    },
    {
      "code": 6028,
      "name": "badPermission",
      "msg": "Wrong permission account"
    },
    {
      "code": 6029,
      "name": "badPrivateSlot",
      "msg": "Not a private position slot"
    },
    {
      "code": 6030,
      "name": "wrongFeed",
      "msg": "Price account is not this market's feed"
    },
    {
      "code": 6031,
      "name": "wrongFeedOwner",
      "msg": "Price account is not owned by the Pyth receiver / MagicBlock oracle program"
    },
    {
      "code": 6032,
      "name": "notFullyVerified",
      "msg": "Pyth price update is not fully Wormhole-verified"
    },
    {
      "code": 6033,
      "name": "notLiquidatable",
      "msg": "Not liquidatable with these accounts"
    },
    {
      "code": 6034,
      "name": "priceWentBack",
      "msg": "This price is older than one this market already used, fetch a fresh one"
    },
    {
      "code": 6035,
      "name": "validatorNotAllowed",
      "msg": "Accounts can only be delegated to an approved ER validator"
    },
    {
      "code": 6036,
      "name": "erCapacity",
      "msg": "Over this ER session's reserved capacity for the market: reserve more on Solana first"
    },
    {
      "code": 6037,
      "name": "erPoolShort",
      "msg": "This ER session's pool cannot cover the gain: close the position on Solana instead"
    },
    {
      "code": 6038,
      "name": "needsTimelock",
      "msg": "This admin change weakens a protection: propose it with propose_change and apply it after the delay"
    },
    {
      "code": 6039,
      "name": "missingAccount",
      "msg": "This admin change needs the account it changes"
    },
    {
      "code": 6040,
      "name": "privateNoTransfer",
      "msg": "A private position cannot be sent: close it, or exit the private session first"
    }
  ],
  "types": [
    {
      "name": "adminChange",
      "docs": [
        "A timelocked admin change (see `propose_change`)."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "delays",
            "fields": [
              {
                "name": "transferDelay",
                "type": "i64"
              },
              {
                "name": "backupDelay",
                "type": "i64"
              }
            ]
          },
          {
            "name": "validators",
            "fields": [
              {
                "name": "validators",
                "type": {
                  "array": [
                    "pubkey",
                    8
                  ]
                }
              }
            ]
          },
          {
            "name": "keeper",
            "fields": [
              {
                "name": "keeper",
                "type": "pubkey"
              }
            ]
          },
          {
            "name": "admin",
            "fields": [
              {
                "name": "admin",
                "type": "pubkey"
              }
            ]
          },
          {
            "name": "maxPriceAge",
            "fields": [
              {
                "name": "market",
                "type": "u16"
              },
              {
                "name": "maxAge",
                "type": "u16"
              }
            ]
          }
        ]
      }
    },
    {
      "name": "agentSession",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "delegate",
            "type": "pubkey"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "maxMargin",
            "docs": [
              "Max margin (6 decimals, mUSDC) per trade (open or add_margin). 0 = unlimited."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "erLedger",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "pendingRescueCollateral",
            "docs": [
              "Collateral locked by `rescue_in_er` while `backup_trader` was not delegated."
            ],
            "type": "u64"
          },
          {
            "name": "pendingRescueTo",
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "deltas",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "marketDelta"
                  }
                },
                8
              ]
            }
          }
        ]
      }
    },
    {
      "name": "market",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "index",
            "type": "u16"
          },
          {
            "name": "oracleCfg",
            "docs": [
              "Price source. Occupies the 32 bytes of the old unused devnet-Pyth field (all zero on existing markets,",
              "i.e. PythPull without a Lazer feed), so existing markets decode unchanged."
            ],
            "type": {
              "defined": {
                "name": "marketOracle"
              }
            }
          },
          {
            "name": "pool",
            "type": "u64"
          },
          {
            "name": "oiLong",
            "type": "u64"
          },
          {
            "name": "oiShort",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "params",
            "type": {
              "defined": {
                "name": "marketParams"
              }
            }
          },
          {
            "name": "erLong",
            "docs": [
              "Part of `oi_long` / `oi_short` reserved by ER sessions (`reserve_er_capacity`), backed by their own pools."
            ],
            "type": "u64"
          },
          {
            "name": "erShort",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "marketDelta",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "poolDelta",
            "docs": [
              "Net change to `market.pool` from ER trades (+fees +losses -gains)."
            ],
            "type": "i64"
          },
          {
            "name": "oiLongDelta",
            "type": "i64"
          },
          {
            "name": "oiShortDelta",
            "type": "i64"
          },
          {
            "name": "reservedLong",
            "docs": [
              "Capacity moved out of the shared Market by `reserve_er_capacity`; ER opens stay within it."
            ],
            "type": "u64"
          },
          {
            "name": "reservedShort",
            "type": "u64"
          },
          {
            "name": "reservedPool",
            "docs": [
              "Pool moved out of the Market with the reservation. ER winners are paid from it plus `pool_delta`."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "marketOracle",
      "docs": [
        "Exactly 32 bytes."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "kind",
            "docs": [
              "0 = PythPull (trustless), 1 = SignedDemo (server-signed; devnet PRIVTEST demo only). Set at creation, never changed."
            ],
            "type": "u8"
          },
          {
            "name": "lazerId",
            "docs": [
              "Pyth Lazer feed id of the MagicBlock real-time oracle inside ERs; 0 = none. Set once by `set_lazer_feed`."
            ],
            "type": "u32"
          },
          {
            "name": "lazerExpo",
            "type": "i8"
          },
          {
            "name": "lazerBump",
            "type": "u8"
          },
          {
            "name": "maxAge",
            "docs": [
              "Oldest Pyth receiver price this market accepts, seconds; 0 = oracle::PYTH_MAX_AGE. Set by `set_max_price_age`."
            ],
            "type": "u16"
          },
          {
            "name": "lastPublishTime",
            "docs": [
              "Publish time of the newest Pyth receiver price this market has used. Older ones are refused."
            ],
            "type": "i64"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                15
              ]
            }
          }
        ]
      }
    },
    {
      "name": "marketParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "symbol",
            "docs": [
              "ASCII, zero padded"
            ],
            "type": {
              "array": [
                "u8",
                12
              ]
            }
          },
          {
            "name": "feedId",
            "docs": [
              "Pyth feed id"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "maxLeverage",
            "type": "u16"
          },
          {
            "name": "maintenanceBps",
            "type": "u16"
          },
          {
            "name": "feeBps",
            "docs": [
              "charged on open and on close"
            ],
            "type": "u16"
          },
          {
            "name": "oiCap",
            "docs": [
              "most open interest per side, 6 decimals"
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "oracle",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "signer",
            "docs": [
              "ed25519 key that signs the mainnet Pyth prices relayed to this program"
            ],
            "type": "pubkey"
          },
          {
            "name": "maxPriceAge",
            "docs": [
              "seconds"
            ],
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "position",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "pendingOwner",
            "docs": [
              "default key = no transfer pending"
            ],
            "type": "pubkey"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "size",
            "type": "u64"
          },
          {
            "name": "entryPrice",
            "type": "u64"
          },
          {
            "name": "margin",
            "type": "u64"
          },
          {
            "name": "openedAt",
            "type": "i64"
          },
          {
            "name": "transferReadyAt",
            "type": "i64"
          },
          {
            "name": "isLong",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "privacyConfig",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "keeper",
            "docs": [
              "Member of every private account; runs liquidations inside the TEE."
            ],
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "proposal",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "change",
            "type": {
              "defined": {
                "name": "adminChange"
              }
            }
          },
          {
            "name": "readyAt",
            "docs": [
              "Unix time from which anyone may apply it."
            ],
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "protocol",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "transferDelay",
            "type": "i64"
          },
          {
            "name": "backupDelay",
            "type": "i64"
          },
          {
            "name": "marketCount",
            "type": "u16"
          },
          {
            "name": "authorityBump",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "trader",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "wallet",
            "type": "pubkey"
          },
          {
            "name": "backup",
            "docs": [
              "default key = no backup"
            ],
            "type": "pubkey"
          },
          {
            "name": "pendingBackup",
            "type": "pubkey"
          },
          {
            "name": "backupReadyAt",
            "docs": [
              "0 = no change pending"
            ],
            "type": "i64"
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "withdrawAmount",
            "type": "u64"
          },
          {
            "name": "withdrawReadyAt",
            "docs": [
              "0 = no withdrawal pending"
            ],
            "type": "i64"
          },
          {
            "name": "lastFaucet",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "validatorAllowlist",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "validators",
            "docs": [
              "Default key = empty slot."
            ],
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
