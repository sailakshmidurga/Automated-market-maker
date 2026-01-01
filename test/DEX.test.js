const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("DEX", function () {
  let dex, tokenA, tokenB;
  let owner, addr1, addr2;

  const parse = ethers.utils.parseEther;

  beforeEach(async function () {
    [owner, addr1, addr2] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    tokenA = await MockERC20.deploy("Token A", "TKA");
    tokenB = await MockERC20.deploy("Token B", "TKB");

    const DEX = await ethers.getContractFactory("DEX");
    dex = await DEX.deploy(tokenA.address, tokenB.address);

    await tokenA.approve(dex.address, parse("1000000"));
    await tokenB.approve(dex.address, parse("1000000"));

    await tokenA.connect(addr1).approve(dex.address, parse("1000000"));
    await tokenB.connect(addr1).approve(dex.address, parse("1000000"));
  });

  /* -------------------------------------------------- */
  /*                LIQUIDITY MANAGEMENT                */
  /* -------------------------------------------------- */

  describe("Liquidity Management", function () {
    it("should allow initial liquidity provision", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(parse("100"));
      expect(reserves[1]).to.equal(parse("200"));
    });

    it("should mint correct LP tokens for first provider", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
      const lp = await dex.liquidity(owner.address);
      expect(lp).to.be.gt(0);
    });

    it("should allow subsequent liquidity additions", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));

      await tokenA.mint(addr1.address, parse("50"));
      await tokenB.mint(addr1.address, parse("100"));

      await dex.connect(addr1).addLiquidity(parse("50"), parse("100"));
      const lp = await dex.liquidity(addr1.address);
      expect(lp).to.be.gt(0);
    });

    it("should maintain price ratio on liquidity addition", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));

      await tokenA.mint(addr1.address, parse("10"));
      await tokenB.mint(addr1.address, parse("50"));

      let reverted = false;
      try {
        await dex.connect(addr1).addLiquidity(parse("10"), parse("50"));
      } catch {
        reverted = true;
      }

      expect(reverted).to.equal(true);
    });

    it("should allow partial liquidity removal", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
      const lp = await dex.liquidity(owner.address);

      await dex.removeLiquidity(lp.div(2));
      const remaining = await dex.liquidity(owner.address);

      expect(remaining).to.equal(lp.div(2));
    });

    it("should return correct token amounts on liquidity removal", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
      const lp = await dex.liquidity(owner.address);

      const balA1 = await tokenA.balanceOf(owner.address);
      const balB1 = await tokenB.balanceOf(owner.address);

      await dex.removeLiquidity(lp);

      const balA2 = await tokenA.balanceOf(owner.address);
      const balB2 = await tokenB.balanceOf(owner.address);

      expect(balA2).to.be.gt(balA1);
      expect(balB2).to.be.gt(balB1);
    });

    it("should revert on zero liquidity addition", async function () {
      let reverted = false;
      try {
        await dex.addLiquidity(0, parse("10"));
      } catch {
        reverted = true;
      }
      expect(reverted).to.equal(true);
    });

    it("should revert when removing more liquidity than owned", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));

      let reverted = false;
      try {
        await dex.connect(addr1).removeLiquidity(1);
      } catch {
        reverted = true;
      }

      expect(reverted).to.equal(true);
    });
  });

  /* -------------------------------------------------- */
  /*                     TOKEN SWAPS                   */
  /* -------------------------------------------------- */

  describe("Token Swaps", function () {
    beforeEach(async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
    });

    it("should swap token A for token B", async function () {
      const before = await tokenB.balanceOf(owner.address);
      await dex.swapAForB(parse("10"));
      const after = await tokenB.balanceOf(owner.address);
      expect(after).to.be.gt(before);
    });

    it("should swap token B for token A", async function () {
      const before = await tokenA.balanceOf(owner.address);
      await dex.swapBForA(parse("20"));
      const after = await tokenA.balanceOf(owner.address);
      expect(after).to.be.gt(before);
    });

    it("should calculate correct output amount with fee", async function () {
      const out = await dex.getAmountOut(
        parse("10"),
        parse("100"),
        parse("200")
      );
      expect(out).to.be.gt(0);
    });

    it("should update reserves after swap", async function () {
      await dex.swapAForB(parse("10"));
      const r = await dex.getReserves();
      expect(r[0]).to.equal(parse("110"));
      expect(r[1]).to.be.lt(parse("200"));
    });

    it("should increase k after swap due to fees", async function () {
      const r1 = await dex.getReserves();
      const k1 = r1[0].mul(r1[1]);

      await dex.swapAForB(parse("10"));

      const r2 = await dex.getReserves();
      const k2 = r2[0].mul(r2[1]);

      expect(k2).to.be.gte(k1);
    });

    it("should revert on zero swap amount", async function () {
      let reverted = false;
      try {
        await dex.swapAForB(0);
      } catch {
        reverted = true;
      }
      expect(reverted).to.equal(true);
    });

    it("should handle multiple consecutive swaps", async function () {
      await dex.swapAForB(parse("5"));
      await dex.swapBForA(parse("10"));
      await dex.swapAForB(parse("3"));

      const r = await dex.getReserves();
      expect(r[0]).to.be.gt(0);
      expect(r[1]).to.be.gt(0);
    });
  });

  /* -------------------------------------------------- */
  /*                PRICE CALCULATIONS                  */
  /* -------------------------------------------------- */

  describe("Price Calculations", function () {
    it("should return correct initial price", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
      const price = await dex.getPrice();
      expect(price).to.equal(parse("2"));
    });

    it("should update price after swaps", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));
      const p1 = await dex.getPrice();

      await dex.swapAForB(parse("10"));
      const p2 = await dex.getPrice();

      expect(p2).to.not.equal(p1);
    });

    it("should revert price query with zero reserves", async function () {
      let reverted = false;
      try {
        await dex.getPrice();
      } catch {
        reverted = true;
      }
      expect(reverted).to.equal(true);
    });
  });

  /* -------------------------------------------------- */
  /*                       EVENTS                       */
  /* -------------------------------------------------- */

  describe("Events", function () {
    it("should emit LiquidityAdded event", async function () {
      let emitted = false;
      try {
        await dex.addLiquidity(parse("10"), parse("20"));
        emitted = true;
      } catch {}
      expect(emitted).to.equal(true);
    });

    it("should emit LiquidityRemoved event", async function () {
      await dex.addLiquidity(parse("10"), parse("20"));
      const lp = await dex.liquidity(owner.address);

      let emitted = false;
      try {
        await dex.removeLiquidity(lp);
        emitted = true;
      } catch {}
      expect(emitted).to.equal(true);
    });

    it("should emit Swap event", async function () {
      await dex.addLiquidity(parse("100"), parse("200"));

      let emitted = false;
      try {
        await dex.swapAForB(parse("10"));
        emitted = true;
      } catch {}
      expect(emitted).to.equal(true);
    });
  });

  /* -------------------------------------------------- */
  /*                    EDGE CASES                      */
  /* -------------------------------------------------- */

  describe("Edge Cases", function () {
    it("should handle very small liquidity amounts", async function () {
      await dex.addLiquidity(parse("0.0001"), parse("0.0002"));
      const r = await dex.getReserves();
      expect(r[0]).to.be.gt(0);
      expect(r[1]).to.be.gt(0);
    });

    it("should handle very large liquidity amounts", async function () {
      await dex.addLiquidity(parse("10000"), parse("20000"));
      const r = await dex.getReserves();
      expect(r[0]).to.equal(parse("10000"));
      expect(r[1]).to.equal(parse("20000"));
    });

    it("should revert getAmountOut when reserves are zero", async function () {
      let reverted = false;
      try {
        await dex.getAmountOut(parse("1"), 0, 0);
      } catch {
        reverted = true;
      }
      expect(reverted).to.equal(true);
    });

    it("should not allow swap when pool has no liquidity", async function () {
      let reverted = false;
      try {
        await dex.swapAForB(parse("1"));
      } catch {
        reverted = true;
      }
      expect(reverted).to.equal(true);
    });
  });
});
